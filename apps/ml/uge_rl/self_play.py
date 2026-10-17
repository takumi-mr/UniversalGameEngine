"""AlphaZero 風の自己対戦を何局も同時に進める（木探索の葉を局をまたいでまとめる）。

1 局ずつ回すと、1 回のループで BatchSimulate に投げる葉は 1 本の木の `batch_size` 個だけで、
学習サーバーの Worker も GPU のバッチ推論も遊んでしまう。ここでは `parallel` 局の木を並べて同時に進め、
1 回のループで全部の木の葉を 1 回の `simulate_batch` と 1 回の NN 推論にまとめる。

1 本の木の探索（`batch_size` 個ずつ virtual loss 付きで選ぶ・1 手あたり `n_simulations` 回）は 1 局ずつのときと同じなので、
並べる局の数を増やしても探索の質は変わらない。全部の局が同じネットで指す（ネットの更新はイテレーションの間だけ）。
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .az_net import Evaluator
from .env import GrpcGameEnv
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


@dataclass
class _Game:
    mcts: MCTS
    root: Node
    first_player: str
    history: list[tuple[np.ndarray, np.ndarray, np.ndarray, str]] = field(default_factory=list)
    moves: int = 0
    sims_done: int = 0
    noised: bool = False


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
) -> list[GameRecord]:
    """n_games 局を、最大 parallel 局ずつ同時に進めて自己対戦する。終わった順に記録を返す。

    env は初期局面（Reset）と葉の展開（BatchSimulate）にだけ使う。探索は局面を渡す Simulate なので、
    1 つの env で何局でも同時に進められる。max_moves を超えた局は引き分けとして打ち切る。
    """
    rng = rng or np.random.default_rng()
    parallel = max(1, min(parallel, n_games))
    games: list[_Game] = []
    records: list[GameRecord] = []
    started = 0

    def start_game() -> _Game:
        obs, legal, active = env.reset()
        mcts = MCTS(None, None, n_actions, mcts_config)
        mcts.rng = rng
        return _Game(mcts=mcts, root=Node(env.state_json, active[0], legal, obs), first_player=active[0])

    while games or started < n_games:
        while len(games) < parallel and started < n_games:
            games.append(start_game())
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

        # 2. 全部の木から葉を選び、1 回の BatchSimulate と 1 回の NN 推論にまとめる
        batches: list[tuple[_Game, SearchBatch]] = []
        for g in games:
            k = min(mcts_config.batch_size, mcts_config.n_simulations - g.sims_done)
            batches.append((g, g.mcts.collect(g.root, k)))
            g.sims_done += k
        _simulate_all(env, batches)
        _evaluate_all(evaluator, batches)

        # 3. 探索を終えた局は 1 手指す
        ready = [g for g in games if g.sims_done >= mcts_config.n_simulations]
        if ready:
            for g in _advance(env, ready, n_actions, temp_moves, max_moves, rng, records):
                games.remove(g)
    return records


def _simulate_all(env: GrpcGameEnv, batches: list[tuple[_Game, SearchBatch]]) -> None:
    requests = [r for _, b in batches for r in b.simulate_requests()]
    if not requests:
        return
    results = env.simulate_batch(requests)
    offset = 0
    for g, b in batches:
        n = len(b.simulations)
        if n:
            g.mcts.apply_simulations(b, results[offset : offset + n])
            offset += n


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


def _advance(
    env: GrpcGameEnv,
    ready: list[_Game],
    n_actions: int,
    temp_moves: int,
    max_moves: int,
    rng: np.random.Generator,
    records: list[GameRecord],
) -> list[_Game]:
    """探索を終えた局で 1 手ずつ指し、終わった局を返す（記録は records に足す）。"""
    moves: list[tuple[_Game, int, int]] = []  # (局, 行動, ルートの合法手の index)
    for g in ready:
        policy = g.mcts.policy(g.root)
        g.history.append((g.root.obs, policy, g.root.legal_mask(n_actions), g.root.player))
        temp = 1.0 if g.moves < temp_moves else 0.0
        action = select_action(policy, g.root.legal, temp, rng)
        moves.append((g, action, int(np.where(g.root.legal == action)[0][0])))

    # 探索回数が少なく未展開だった手は、まとめて 1 回で展開する
    missing = [(g, action, idx) for g, action, idx in moves if g.root.children[idx] is None]
    if missing:
        results = env.simulate_batch([(g.root.state_json, g.root.player, action) for g, action, _ in missing])
        for (g, _, idx), res in zip(missing, results):
            if not res.ok:
                raise RuntimeError(res.error)
            g.root.children[idx] = Node(
                res.state_json,
                g.root.player if res.done else (res.next_player or g.root.player),
                res.legal_actions,
                res.obs,
                terminal=res.done,
                value=res.reward,
            )

    finished: list[_Game] = []
    for g, _, idx in moves:
        child = g.root.children[idx]
        assert child is not None
        g.moves += 1
        if child.terminal:
            # child.player は最後に指したプレイヤー、value はその視点の報酬
            last_mover, reward = child.player, child.value
        elif max_moves and g.moves >= max_moves:
            last_mover, reward = g.root.player, 0.0
        else:
            # 部分木を再利用する（ノイズは次の探索の前に改めて加える）
            g.root = child
            g.sims_done = 0
            g.noised = False
            continue
        records.append(GameRecord(g.history, g.moves, g.first_player, last_mover, float(reward)))
        finished.append(g)
    return finished
