"""AlphaZero 風の自己対戦を何局も同時に進める（木探索の葉を局をまたいでまとめる）。

1 局ずつ回すと、1 回のループで BatchSimulate に投げる葉は 1 本の木の `batch_size` 個だけで、
学習サーバーの Worker も GPU のバッチ推論も遊んでしまう。ここでは `parallel` 局の木を並べて同時に進め、
1 回のループで全部の木の葉を 1 回の展開（学習サーバー）と 1 回の NN 推論にまとめる。

1 本の木の探索（`batch_size` 個ずつ virtual loss 付きで選ぶ・1 手あたり `n_simulations` 回）は 1 局ずつのときと同じなので、
並べる局の数を増やしても探索の質は変わらない。全部の局が同じネットで指す（ネットの更新はイテレーションの間だけ）。

局面は既定で学習サーバーに覚えさせ、番号（handle）だけをやりとりする（`use_handles`。局面の JSON を毎回往復させない）。
- 1 局ごとにグループを作り、根の局面を登録する。葉の展開は SimulateHandles
- 1 手指したら、選ばなかった手の先の局面を捨てる（ReleaseStates）。局が終わったらグループごと捨てる
- 局面が失われていたら（学習サーバーの Worker が落ちた・しばらく使われなかった）、その局だけ最初からやり直す
`use_handles=False` なら局面の JSON を渡す BatchSimulate で探索する（前の方式）。
"""

from __future__ import annotations

import sys
import uuid
from dataclasses import dataclass, field

import numpy as np

from .az_net import Evaluator
from .env import GrpcGameEnv, StepResult
from .mcts import MCTS, MCTSConfig, Node, SearchBatch, select_action


@dataclass
class GameRecord:
    """1 局分の記録。history は (観測, 訪問回数分布, 合法手マスク, 手番のプレイヤー) の並び。"""

    history: list[tuple[np.ndarray, np.ndarray, np.ndarray, str]]
    moves: int
    first_player: str
    last_mover: str
    # last_mover 視点の結果（勝 1 / 負 -1 / 引分・打ち切り 0）
    reward: float

    @property
    def first_result(self) -> float:
        """先手視点の結果。"""
        return self.reward if self.first_player == self.last_mover else -self.reward

    def value_for(self, player: str) -> float:
        """player 視点の結果（学習の価値の教師）。"""
        return self.reward if player == self.last_mover else -self.reward


@dataclass(eq=False)  # 局ごとに別のもの（set に入れる・同じ中身でも区別する）
class _Game:
    mcts: MCTS
    root: Node
    first_player: str
    # 局面を覚えさせたグループ（use_handles のときだけ）
    group: str = ""
    history: list[tuple[np.ndarray, np.ndarray, np.ndarray, str]] = field(default_factory=list)
    moves: int = 0
    sims_done: int = 0
    noised: bool = False


class _Runner:
    def __init__(
        self,
        env: GrpcGameEnv,
        evaluator: Evaluator,
        n_actions: int,
        config: MCTSConfig,
        temp_moves: int,
        max_moves: int,
        rng: np.random.Generator,
        use_handles: bool,
    ) -> None:
        self.env = env
        self.evaluator = evaluator
        self.n_actions = n_actions
        self.cfg = config
        self.temp_moves = temp_moves
        self.max_moves = max_moves
        self.rng = rng
        self.use_handles = use_handles
        # このループで捨てる局面の番号（まとめて 1 回で捨てる）
        self.discard: list[int] = []
        self.discard_groups: list[str] = []
        self.restarts = 0

    def start_game(self) -> _Game:
        obs, legal, active = self.env.reset()
        mcts = MCTS(None, None, self.n_actions, self.cfg)
        mcts.rng = self.rng
        root = Node(self.env.state_json, active[0], legal, obs)
        game = _Game(mcts=mcts, root=root, first_player=active[0])
        if self.use_handles:
            game.group = uuid.uuid4().hex
            [root.handle] = self.env.register_states(game.group, [root.state_json])
            if not root.handle:
                raise RuntimeError("the RL server could not register the initial state")
            # 番号で持つので、局面の JSON は手元に残さない
            root.state_json = ""
        return game

    def finish_game(self, game: _Game) -> None:
        if game.group:
            self.discard_groups.append(game.group)

    def simulate(self, requests: list[tuple[Node, int]]) -> list[StepResult]:
        """(ノード, 行動) を学習サーバーでまとめて展開する。"""
        if self.use_handles:
            return self.env.simulate_handles([(node.handle, node.player, action) for node, action in requests])
        return self.env.simulate_batch([(node.state_json, node.player, action) for node, action in requests])

    def flush_releases(self) -> None:
        if self.discard or self.discard_groups:
            self.env.release_states(self.discard, self.discard_groups)
            self.discard, self.discard_groups = [], []

    def drop_subtree(self, node: Node | None, keep: Node | None = None) -> None:
        """node から下の局面の番号を捨てる対象に足す（keep の部分木は残す）。"""
        if not self.use_handles:
            return
        stack = [node]
        while stack:
            n = stack.pop()
            if n is None or n is keep:
                continue
            if n.handle:
                self.discard.append(n.handle)
            stack.extend(n.children)


def self_play(
    env: GrpcGameEnv,
    evaluator: Evaluator,
    n_actions: int,
    mcts_config: MCTSConfig,
    n_games: int,
    parallel: int,
    temp_moves: int,
    max_moves: int = 0,
    rng: np.random.Generator | None = None,
    use_handles: bool = True,
) -> list[GameRecord]:
    """n_games 局を、最大 parallel 局ずつ同時に進めて自己対戦する。終わった順に記録を返す。

    env は初期局面（Reset）と葉の展開（学習サーバー）にだけ使う。探索は局面を渡す（または番号で指す）展開なので、
    1 つの env で何局でも同時に進められる。max_moves を超えた局は引き分けとして打ち切る。
    """
    runner = _Runner(
        env, evaluator, n_actions, mcts_config, temp_moves, max_moves, rng or np.random.default_rng(), use_handles
    )
    parallel = max(1, min(parallel, n_games))
    games: list[_Game] = []
    records: list[GameRecord] = []
    started = 0

    try:
        while games or started < n_games:
            while len(games) < parallel and started < n_games:
                games.append(runner.start_game())
                started += 1

            # 1. まだ評価していないルート（新しい局・探索で届かなかった手を指した後）をまとめて評価する
            fresh = [g for g in games if not g.root.expanded and not g.root.terminal]
            if fresh:
                obs = np.stack([g.root.obs for g in fresh])
                masks = np.stack([g.root.legal_mask(n_actions) for g in fresh])
                priors, _ = evaluator.evaluate(obs, masks)
                for g, p in zip(fresh, priors):
                    g.root.expand(p)
            for g in games:
                if not g.noised:
                    g.mcts.add_root_noise(g.root)
                    g.noised = True

            # 2. 全部の木から葉を選び、1 回の展開と 1 回の NN 推論にまとめる
            batches: list[tuple[_Game, SearchBatch]] = []
            for g in games:
                k = min(mcts_config.batch_size, mcts_config.n_simulations - g.sims_done)
                batches.append((g, g.mcts.collect(g.root, k)))
                g.sims_done += k
            lost = _simulate_all(runner, batches)
            _evaluate_all(evaluator, [(g, b) for g, b in batches if g not in lost])

            # 3. 探索を終えた局は 1 手指す
            ready = [g for g in games if g.sims_done >= mcts_config.n_simulations and g not in lost]
            if ready:
                finished, lost_in_advance = _advance(runner, ready, records)
                lost |= lost_in_advance
                for g in finished:
                    runner.finish_game(g)
                    games.remove(g)

            # 局面が失われた局は捨てて、最初からやり直す
            for g in lost:
                runner.restarts += 1
                runner.finish_game(g)
                games[games.index(g)] = runner.start_game()
            if lost:
                print(
                    f"[self_play] {len(lost)} game(s) lost their states on the RL server; restarted them",
                    file=sys.stderr,
                    flush=True,
                )
            runner.flush_releases()
    finally:
        # 途中で失敗しても、覚えさせた局面を学習サーバーに残さない
        for g in games:
            runner.finish_game(g)
        try:
            runner.flush_releases()
        except Exception:  # noqa: BLE001  後片付けの失敗で元の例外を隠さない
            pass
    return records


def _simulate_all(runner: _Runner, batches: list[tuple[_Game, SearchBatch]]) -> set[_Game]:
    """全部の木の葉をまとめて展開する。局面が失われていた局を返す（その局の木には反映しない）。"""
    requests = [
        (node, int(node.legal[idx])) for _, b in batches for _, node, idx in b.simulations
    ]
    lost: set[_Game] = set()
    if not requests:
        return lost
    results = runner.simulate(requests)
    offset = 0
    for g, b in batches:
        n = len(b.simulations)
        if n:
            chunk = results[offset : offset + n]
            offset += n
            if any(r.state_lost for r in chunk):
                lost.add(g)
                continue
            g.mcts.apply_simulations(b, chunk)
    return lost


def _evaluate_all(evaluator: Evaluator, batches: list[tuple[_Game, SearchBatch]]) -> None:
    pending = [(g, b) for g, b in batches if b.evaluations]
    if not pending:
        return
    inputs = [g.mcts.evaluation_inputs(b) for g, b in pending]
    priors, values = evaluator.evaluate(np.concatenate([o for o, _ in inputs]), np.concatenate([m for _, m in inputs]))
    offset = 0
    for g, b in pending:
        n = len(b.evaluations)
        g.mcts.apply_evaluations(b, priors[offset : offset + n], values[offset : offset + n])
        offset += n


def _advance(runner: _Runner, ready: list[_Game], records: list[GameRecord]) -> tuple[list[_Game], set[_Game]]:
    """探索を終えた局で 1 手ずつ指す。(終わった局, 局面が失われていた局) を返す（記録は records に足す）。"""
    moves: list[tuple[_Game, int, int]] = []  # (局, 行動, ルートの合法手の index)
    for g in ready:
        policy = g.mcts.policy(g.root)
        g.history.append((g.root.obs, policy, g.root.legal_mask(runner.n_actions), g.root.player))
        temp = 1.0 if g.moves < runner.temp_moves else 0.0
        action = select_action(policy, g.root.legal, temp, runner.rng)
        moves.append((g, action, int(np.where(g.root.legal == action)[0][0])))

    # 探索回数が少なく未展開だった手は、まとめて 1 回で展開する
    lost: set[_Game] = set()
    missing = [(g, action, idx) for g, action, idx in moves if g.root.children[idx] is None]
    if missing:
        results = runner.simulate([(g.root, action) for g, action, _ in missing])
        for (g, _, idx), res in zip(missing, results):
            if res.state_lost:
                lost.add(g)
                continue
            if not res.ok:
                raise RuntimeError(res.error)
            g.root.children[idx] = Node(
                res.state_json,
                g.root.player if res.done else (res.next_player or g.root.player),
                res.legal_actions,
                res.obs,
                terminal=res.done,
                value=res.reward,
                handle=res.handle,
            )

    finished: list[_Game] = []
    for g, _, idx in moves:
        if g in lost:
            continue
        child = g.root.children[idx]
        assert child is not None
        g.moves += 1
        if child.terminal:
            # child.player は最後に指したプレイヤー、value はその視点の報酬
            last_mover, reward = child.player, child.value
        elif runner.max_moves and g.moves >= runner.max_moves:
            last_mover, reward = g.root.player, 0.0
        else:
            # 部分木を再利用する（ノイズは次の探索の前に改めて加える）。選ばなかった手の先の局面は捨てる
            runner.drop_subtree(g.root, keep=child)
            g.root = child
            g.sims_done = 0
            g.noised = False
            continue
        records.append(GameRecord(g.history, g.moves, g.first_player, last_mover, float(reward)))
        finished.append(g)
    return finished, lost
