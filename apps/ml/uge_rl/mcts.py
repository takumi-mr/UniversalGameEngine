"""gRPC Simulate を使った PUCT モンテカルロ木探索（AlphaZero 風）。

ルールは Python 側に持たない。ノードの展開はすべてサーバーの `BatchSimulate` に委ね、
葉の評価は Policy/Value ネットで行う。往復回数を抑えるため、1 回のループで `batch_size` 個の葉を
virtual loss 付きで選び、まとめて展開・評価する。

1 回のループは `collect`（葉を選ぶ）→ `apply_simulations`（BatchSimulate の結果で子を作る）→
`apply_evaluations`（NN の結果で展開してバックアップ）の 3 段に分かれている。`run` は 1 つの木でこれを回し、
`self_play.py` は何局もの木の葉を 1 回の BatchSimulate / NN 推論にまとめて回す。

価値の符号規約:
  - Node.player はそのノードで手番のプレイヤー。NN の value も obs も Node.player 視点。
  - 終局ノードは手番がないので、最後に指したプレイヤー（親の player）を Node.player とし、
    value にはそのプレイヤー視点の報酬を入れる。
  - 辺 (node, a) の W/Q は node.player 視点。バックアップ時は player が一致すれば +v、違えば -v。

速さ: 葉を選ぶ（`_select`）のが Python 側でいちばん重い。合法手が数十個の小さな配列では numpy の呼び出しの
固定の手間が計算より大きいので、Q（= W / N）・c_puct × 事前確率・N の合計はノードに持っておいて辺を更新するたびに直し、
1 段あたりの numpy の呼び出しを減らしている（`_score`）。
"""

from __future__ import annotations

import math

from dataclasses import dataclass, field

import numpy as np

from .az_net import Evaluator
from .env import GrpcGameEnv


@dataclass
class MCTSConfig:
    n_simulations: int = 100
    batch_size: int = 16  # 1 回の simulate_batch / NN 推論でまとめて展開する葉の数
    c_puct: float = 1.5
    dirichlet_alpha: float = 0.3
    dirichlet_eps: float = 0.25
    virtual_loss: float = 1.0


class Node:
    __slots__ = (
        "state_json",
        "player",
        "legal",
        "obs",
        "priors",
        "N",
        "W",
        "Q",
        "cp",
        "n_total",
        "_buf",
        "children",
        "terminal",
        "value",
        "expanded",
        "handle",
    )

    def __init__(
        self,
        state_json: str,
        player: str,
        legal: np.ndarray,
        obs: np.ndarray,
        terminal: bool = False,
        value: float = 0.0,
        handle: int = 0,
    ):
        # 局面は state_json（局面の JSON を渡す経路）か handle（学習サーバーが覚えている局面の番号）のどちらかで持つ
        self.state_json = state_json
        self.handle = handle
        self.player = player
        self.legal = np.asarray(legal, dtype=np.int64)
        self.obs = obs
        self.terminal = terminal
        self.value = value
        self.expanded = False
        n = len(self.legal)
        # 辺ごとの統計。Q = W / N（N = 0 なら 0）、cp = c_puct × priors、n_total = N の合計は、
        # 辺を更新するたびに直す（_select で毎回計算し直さない）
        self.N = np.zeros(n, dtype=np.float32)
        self.W = np.zeros(n, dtype=np.float32)
        self.Q = np.zeros(n, dtype=np.float32)
        self.n_total = 0.0
        self._buf = np.empty(n, dtype=np.float32)
        self.priors = np.zeros(n, dtype=np.float32)
        self.cp = self.priors
        self.children: list[Node | None] = [None] * n

    def expand(self, priors_full: np.ndarray, c_puct: float) -> None:
        p = priors_full[self.legal].astype(np.float32)
        s = p.sum()
        priors = p / s if s > 0 else np.full(len(self.legal), 1.0 / max(1, len(self.legal)), np.float32)
        self.set_priors(priors, c_puct)
        self.expanded = True

    def set_priors(self, priors: np.ndarray, c_puct: float) -> None:
        self.priors = priors
        self.cp = (c_puct * priors).astype(np.float32)

    def add_visit(self, i: int, dn: float, dw: float) -> None:
        """辺 i の N に dn、W に dw を足し、Q と n_total を直す。"""
        n = float(self.N[i]) + dn
        w = float(self.W[i]) + dw
        self.N[i] = n
        self.W[i] = w
        self.Q[i] = w / n if n > 0 else 0.0
        self.n_total += dn

    def _score(self) -> int:
        """PUCT の値 Q + c_puct × P × sqrt(N の合計 + 1) / (1 + N) がいちばん大きい辺。"""
        buf = self._buf
        np.add(self.N, 1.0, out=buf)
        np.divide(self.cp, buf, out=buf)
        np.multiply(buf, math.sqrt(self.n_total + 1.0), out=buf)
        np.add(buf, self.Q, out=buf)
        return int(buf.argmax())

    def visit_counts_full(self, n_actions: int) -> np.ndarray:
        out = np.zeros(n_actions, dtype=np.float32)
        out[self.legal] = self.N
        return out

    def legal_mask(self, n_actions: int) -> np.ndarray:
        m = np.zeros(n_actions, dtype=bool)
        m[self.legal] = True
        return m


def legal_masks(nodes: list[Node], n_actions: int) -> np.ndarray:
    """nodes の合法手マスク (len(nodes), n_actions) を 1 回の書き込みで作る。"""
    masks = np.zeros((len(nodes), n_actions), dtype=bool)
    if nodes:
        rows = np.repeat(np.arange(len(nodes)), [len(n.legal) for n in nodes])
        masks[rows, np.concatenate([n.legal for n in nodes])] = True
    return masks


Path = list[tuple["Node", int]]


@dataclass
class SearchBatch:
    """1 回のループで選んだ葉。simulations は BatchSimulate で子を作る辺、evaluations は NN で評価するノード。"""

    simulations: list[tuple[Path, Node, int]] = field(default_factory=list)
    evaluations: list[tuple[Path, Node]] = field(default_factory=list)

    def simulate_requests(self) -> list[tuple[str, str, int]]:
        """BatchSimulate に渡す (state_json, player_id, action_id)。"""
        return [(node.state_json, node.player, int(node.legal[idx])) for _, node, idx in self.simulations]

    def handle_requests(self) -> list[tuple[int, str, int]]:
        """SimulateHandles に渡す (handle, player_id, action_id)。"""
        return [(node.handle, node.player, int(node.legal[idx])) for _, node, idx in self.simulations]


class MCTS:
    def __init__(self, env: GrpcGameEnv | None, evaluator: Evaluator | None, n_actions: int, config: MCTSConfig):
        self.env = env
        self.evaluator = evaluator
        self.n_actions = n_actions
        self.cfg = config
        self.rng = np.random.default_rng()

    # ------------------------------------------------------------------ 公開 API
    def make_root(self, state_json: str, player: str, legal: np.ndarray, obs: np.ndarray) -> Node:
        return Node(state_json, player, legal, obs)

    def run(self, root: Node, add_noise: bool = True) -> np.ndarray:
        """root から n_simulations 回探索し、訪問回数分布 (n_actions,) を返す。"""
        assert self.env is not None and self.evaluator is not None
        if not root.expanded and not root.terminal:
            self._evaluate_and_expand([root])
        if add_noise:
            self.add_root_noise(root)

        done = 0
        while done < self.cfg.n_simulations:
            k = min(self.cfg.batch_size, self.cfg.n_simulations - done)
            batch = self.collect(root, k)
            if batch.simulations:
                self.apply_simulations(batch, self.env.simulate_batch(batch.simulate_requests()))
            if batch.evaluations:
                priors, values = self.evaluator.evaluate(*self.evaluation_inputs(batch))
                self.apply_evaluations(batch, priors, values)
            done += k
        return self.policy(root)

    def add_root_noise(self, root: Node) -> None:
        """ルートの事前確率に Dirichlet ノイズを混ぜる（自己対戦の探索の多様性のため）。"""
        if len(root.legal) > 1:
            noise = self.rng.dirichlet([self.cfg.dirichlet_alpha] * len(root.legal)).astype(np.float32)
            root.set_priors((1 - self.cfg.dirichlet_eps) * root.priors + self.cfg.dirichlet_eps * noise, self.cfg.c_puct)

    def policy(self, root: Node) -> np.ndarray:
        """ルートの訪問回数分布 (n_actions,)。"""
        counts = root.visit_counts_full(self.n_actions)
        total = counts.sum()
        return counts / total if total > 0 else root.legal_mask(self.n_actions).astype(np.float32) / len(root.legal)

    def collect(self, root: Node, k: int) -> SearchBatch:
        """葉を k 回選ぶ。終局ノードに届いたものはその場でバックアップし、展開が要るものを SearchBatch で返す。"""
        batch = SearchBatch()
        seen_edges: set[tuple[int, int]] = set()
        seen_nodes: set[int] = set()
        for _ in range(k):
            path, node, idx = self._select(root)
            if idx is None:
                if node.terminal:
                    self._backup(path, node.value, node.player)
                elif id(node) in seen_nodes:
                    # 未展開のノード（ルート）を同じバッチで二重に評価しない
                    self._revert(path)
                else:
                    seen_nodes.add(id(node))
                    batch.evaluations.append((path, node))
                continue
            key = (id(node), idx)
            if key in seen_edges:
                # 同じ辺を同一バッチ内で二重に展開しない（virtual loss を戻して捨てる）
                self._revert(path)
                continue
            seen_edges.add(key)
            batch.simulations.append((path, node, idx))
        return batch

    def apply_simulations(self, batch: SearchBatch, results: list) -> None:
        """BatchSimulate の結果（simulate_requests と同じ順番）で子を作る。終局はバックアップ、それ以外は評価待ちに足す。"""
        for (path, node, idx), res in zip(batch.simulations, results):
            if not res.ok:
                raise RuntimeError(f"simulate failed: {res.error}")
            if res.done:
                child = Node(
                    res.state_json, node.player, np.empty(0, np.int64), res.obs, terminal=True, value=res.reward
                )
                node.children[idx] = child
                self._backup(path, child.value, child.player)
            else:
                child = Node(
                    res.state_json, res.next_player or node.player, res.legal_actions, res.obs, handle=res.handle
                )
                node.children[idx] = child
                batch.evaluations.append((path, child))

    def evaluation_inputs(self, batch: SearchBatch) -> tuple[np.ndarray, np.ndarray]:
        """NN に渡す (観測, 合法手マスク)。"""
        nodes = [node for _, node in batch.evaluations]
        return np.stack([n.obs for n in nodes]), legal_masks(nodes, self.n_actions)

    def apply_evaluations(self, batch: SearchBatch, priors: np.ndarray, values: np.ndarray) -> None:
        """NN の結果（evaluation_inputs と同じ順番）で展開し、価値をバックアップする。"""
        for (path, node), p, v in zip(batch.evaluations, priors, values):
            node.expand(p, self.cfg.c_puct)
            self._backup(path, float(v), node.player)

    # ------------------------------------------------------------------ 内部
    def _select(self, root: Node) -> tuple[list[tuple[Node, int]], Node, int | None]:
        """PUCT で葉まで降りる。戻り値: (経路, 到達ノード, 未展開の辺 index or None)。virtual loss を経路に加える。"""
        path: list[tuple[Node, int]] = []
        node = root
        while True:
            if node.terminal:
                return path, node, None
            if not node.expanded:
                return path, node, None
            i = node._score()
            path.append((node, i))
            node.add_visit(i, self.cfg.virtual_loss, -self.cfg.virtual_loss)
            child = node.children[i]
            if child is None:
                return path, node, i
            node = child

    def _backup(self, path: list[tuple[Node, int]], value: float, value_player: str) -> None:
        vl = self.cfg.virtual_loss
        for node, i in path:
            node.add_visit(i, 1.0 - vl, vl + (value if node.player == value_player else -value))

    def _revert(self, path: list[tuple[Node, int]]) -> None:
        vl = self.cfg.virtual_loss
        for node, i in path:
            node.add_visit(i, -vl, vl)

    def _evaluate_and_expand(self, nodes: list[Node]) -> np.ndarray:
        assert self.evaluator is not None
        obs = np.stack([n.obs for n in nodes])
        priors, values = self.evaluator.evaluate(obs, legal_masks(nodes, self.n_actions))
        for node, p in zip(nodes, priors):
            node.expand(p, self.cfg.c_puct)
        return values


def select_action(policy: np.ndarray, legal: np.ndarray, temperature: float, rng: np.random.Generator) -> int:
    """訪問回数分布から手を選ぶ。temperature=0 なら argmax。"""
    p = policy[legal]
    if temperature <= 1e-6 or p.sum() <= 0:
        return int(legal[int(np.argmax(p))])
    p = p ** (1.0 / temperature)
    p = p / p.sum()
    return int(rng.choice(legal, p=p))
