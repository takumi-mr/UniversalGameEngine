"""何局も同時に進める自己対戦（self_play.py）を、サーバーなしで検証する。

    cd apps/ml && python -m pytest tests -q

ゲームは test_mcts.py と同じ「数当て」（残り手数が 0 になったとき、最後に指したプレイヤーが行動 1 なら勝ち）。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tests.test_mcts import N_ACTIONS, FakeEnv, UniformEvaluator, _obs  # noqa: E402
from uge_rl.mcts import MCTSConfig  # noqa: E402
from uge_rl.self_play import self_play  # noqa: E402

GAME_LENGTH = 4


class FakeGameEnv(FakeEnv):
    """Reset で初期局面を返し、BatchSimulate の呼び出し回数と件数を数える。"""

    def __init__(self) -> None:
        super().__init__()
        self.state_json = ""
        self.resets = 0
        self.items = 0

    def reset(self):
        self.resets += 1
        self.state_json = json.dumps({"remaining": GAME_LENGTH, "player": "A"})
        return _obs(GAME_LENGTH, "A"), np.array([0, 1], np.int64), ["A"]

    def simulate_batch(self, items):
        self.items += len(items)
        return super().simulate_batch(items)


class CountingEvaluator(UniformEvaluator):
    def __init__(self) -> None:
        self.batch_sizes: list[int] = []

    def evaluate(self, obs_batch, legal_masks):
        self.batch_sizes.append(len(obs_batch))
        return super().evaluate(obs_batch, legal_masks)


def run(n_games: int, parallel: int, max_moves: int = 0, sims: int = 32, batch: int = 8):
    env = FakeGameEnv()
    evaluator = CountingEvaluator()
    records = self_play(
        env,
        evaluator,
        N_ACTIONS,
        MCTSConfig(n_simulations=sims, batch_size=batch),
        n_games=n_games,
        parallel=parallel,
        temp_moves=0,
        max_moves=max_moves,
        rng=np.random.default_rng(0),
    )
    return records, env, evaluator


def test_plays_all_games_to_the_end() -> None:
    records, env, _ = run(n_games=5, parallel=3)
    assert len(records) == 5
    assert env.resets == 5
    for r in records:
        assert r.moves == GAME_LENGTH
        assert len(r.history) == GAME_LENGTH
        # 手番は交互（A, B, A, B）で、最後に指したのは B
        assert [player for *_, player in r.history] == ["A", "B", "A", "B"]
        assert r.last_mover == "B"
        assert r.reward in (1.0, -1.0)
        # 価値の教師は手番ごとに符号が反転する
        assert r.value_for("A") == -r.value_for("B")


def test_last_move_prefers_the_winning_action() -> None:
    """同時に進めても、1 局ずつと同じく探索が勝ち手（最後の手で行動 1）を選ぶこと。"""
    records, _, _ = run(n_games=6, parallel=6, sims=64)
    for r in records:
        _, policy, _, _ = r.history[-1]
        assert policy[1] > policy[0]
        assert r.reward == 1.0


def test_leaves_are_batched_across_games() -> None:
    """同時に進める局が多いほど、BatchSimulate と NN 推論の回数が減り、1 回あたりの件数が増えること。"""
    _, env_seq, ev_seq = run(n_games=8, parallel=1)
    _, env_par, ev_par = run(n_games=8, parallel=8)
    assert env_par.calls * 4 <= env_seq.calls
    assert len(ev_par.batch_sizes) * 4 <= len(ev_seq.batch_sizes)
    # 1 本の木の 1 回分（batch_size = 8）を超えて、局をまたいでまとまっている
    assert max(ev_par.batch_sizes) > 8
    assert max(ev_seq.batch_sizes) <= 8


def test_max_moves_cuts_games_as_draws() -> None:
    records, _, _ = run(n_games=3, parallel=2, max_moves=2)
    assert len(records) == 3
    for r in records:
        assert r.moves == 2
        assert r.reward == 0.0
        assert r.first_result == 0.0


def test_simulate_batch_is_split_by_items_and_bytes() -> None:
    """GrpcGameEnv.simulate_batch は件数・バイト数の上限ごとに分けて投げる（順番は保つ）。"""
    from uge_rl.env import GrpcGameEnv

    env = GrpcGameEnv(batch_chunk_items=3, batch_chunk_bytes=10)
    items = [("x" * n, "A", i) for i, n in enumerate([1, 1, 1, 1, 8, 8, 1])]
    chunks = env._chunks(items)
    assert [len(c) for c in chunks] == [3, 2, 2]  # [1,1,1] 件数の上限・[1,8] と [8,1] はバイトの上限
    assert [i for c in chunks for _, _, i in c] == list(range(len(items)))
    # 1 件で上限を超えても、その 1 件だけのまとまりにする
    assert [len(c) for c in env._chunks([("x" * 50, "A", 0), ("x", "A", 1)])] == [1, 1]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("ok", name)
