"""何局も同時に進める自己対戦（self_play.py）を、サーバーなしで検証する。

    cd apps/ml && python -m pytest tests -q

ゲームは test_mcts.py と同じ「数当て」（残り手数が 0 になったとき、最後に指したプレイヤーが行動 1 なら勝ち）。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tests.test_mcts import N_ACTIONS, FakeEnv, UniformEvaluator, _obs  # noqa: E402
from uge_rl.env import STATE_NOT_FOUND, StepResult  # noqa: E402
from uge_rl.mcts import MCTSConfig  # noqa: E402
from uge_rl.self_play import self_play  # noqa: E402

GAME_LENGTH = 4


class FakeGameEnv(FakeEnv):
    """Reset で初期局面を返し、展開の呼び出し回数と件数を数える。局面の番号の経路は手元の表で真似る。"""

    def __init__(self, lose_after: int | None = None) -> None:
        super().__init__()
        self.state_json = ""
        self.resets = 0
        self.items = 0
        self.states: dict[int, tuple[str, str]] = {}  # handle → (group, state_json)
        self.next_handle = 1
        self.released_groups: list[str] = []
        # この回数だけ SimulateHandles を呼んだら、1 つのグループの局面を失わせる（Worker が落ちたのと同じ）
        self.lose_after = lose_after
        self.handle_calls = 0

    def _add(self, group: str, state_json: str) -> int:
        h = self.next_handle
        self.next_handle += 1
        self.states[h] = (group, state_json)
        return h

    def register_states(self, group, state_jsons):
        return [self._add(group, s) for s in state_jsons]

    def simulate_handles(self, items):
        self.handle_calls += 1
        if self.lose_after is not None and self.handle_calls == self.lose_after and self.states:
            lost_group = next(iter(self.states.values()))[0]
            self.states = {h: v for h, v in self.states.items() if v[0] != lost_group}
        out = []
        for handle, player, action in items:
            if handle not in self.states:
                out.append(
                    StepResult(
                        obs=np.zeros(2, np.float32),
                        legal_actions=np.empty(0, np.int64),
                        reward=0.0,
                        done=False,
                        error=f"{STATE_NOT_FOUND}: {handle}",
                    )
                )
                continue
            group, state_json = self.states[handle]
            res = self.simulate_batch([(state_json, player, action)])[0]
            res.handle = 0 if res.done else self._add(group, res.state_json)
            res.state_json = ""
            out.append(res)
        return out

    def release_states(self, handles=(), groups=()):
        for h in handles:
            self.states.pop(h, None)
        for g in groups:
            self.released_groups.append(g)
            self.states = {h: v for h, v in self.states.items() if v[0] != g}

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


def run(
    n_games: int,
    parallel: int,
    max_moves: int = 0,
    sims: int = 32,
    batch: int = 8,
    use_handles: bool = True,
    env: FakeGameEnv | None = None,
):
    env = env or FakeGameEnv()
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
        use_handles=use_handles,
    )
    return records, env, evaluator


both_paths = pytest.mark.parametrize("use_handles", [True, False], ids=["handles", "json"])


@both_paths
def test_plays_all_games_to_the_end(use_handles: bool) -> None:
    records, env, _ = run(n_games=5, parallel=3, use_handles=use_handles)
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


@both_paths
def test_last_move_prefers_the_winning_action(use_handles: bool) -> None:
    """同時に進めても、1 局ずつと同じく探索が勝ち手（最後の手で行動 1）を選ぶこと。"""
    records, _, _ = run(n_games=6, parallel=6, sims=64, use_handles=use_handles)
    for r in records:
        _, policy, _, _ = r.history[-1]
        assert policy[1] > policy[0]
        assert r.reward == 1.0


@both_paths
def test_leaves_are_batched_across_games(use_handles: bool) -> None:
    """同時に進める局が多いほど、展開と NN 推論の回数が減り、1 回あたりの件数が増えること。"""
    _, env_seq, ev_seq = run(n_games=8, parallel=1, use_handles=use_handles)
    _, env_par, ev_par = run(n_games=8, parallel=8, use_handles=use_handles)
    calls = (lambda e: e.handle_calls) if use_handles else (lambda e: e.calls)
    assert calls(env_par) * 4 <= calls(env_seq)
    assert len(ev_par.batch_sizes) * 4 <= len(ev_seq.batch_sizes)
    # 1 本の木の 1 回分（batch_size = 8）を超えて、局をまたいでまとまっている
    assert max(ev_par.batch_sizes) > 8
    assert max(ev_seq.batch_sizes) <= 8


@both_paths
def test_max_moves_cuts_games_as_draws(use_handles: bool) -> None:
    records, _, _ = run(n_games=3, parallel=2, max_moves=2, use_handles=use_handles)
    assert len(records) == 3
    for r in records:
        assert r.moves == 2
        assert r.reward == 0.0
        assert r.first_result == 0.0


def test_handles_never_send_states_and_are_all_released() -> None:
    """番号の経路では局面の JSON を往復させず、終わったら覚えさせた局面がすべて捨てられていること。"""
    records, env, _ = run(n_games=5, parallel=3, sims=32)
    assert len(records) == 5
    # 局面の JSON を渡す展開（BatchSimulate）は呼ばれていない（FakeEnv.calls は simulate_handles の内側でも数える）
    assert env.handle_calls > 0
    assert env.states == {}
    assert len(set(env.released_groups)) == 5


def test_each_move_releases_the_discarded_subtrees() -> None:
    """1 手指すごとに、選ばなかった手の先の局面が捨てられる（局が続いている間も局面が増え続けない）。"""
    env = FakeGameEnv()
    sizes: list[int] = []
    original = env.release_states

    def spy(handles=(), groups=()):
        original(handles, groups)
        sizes.append(len(env.states))

    env.release_states = spy  # type: ignore[method-assign]
    run(n_games=1, parallel=1, sims=64, env=env)
    # 途中の手でも捨てていて、覚えている局面は 1 手分の探索の木を大きく超えない
    assert len(sizes) >= GAME_LENGTH - 1
    assert max(sizes) <= 64 + 1


def test_lost_states_restart_only_that_game() -> None:
    """学習サーバーで局面が失われた局は最初からやり直し、ほかの局は続けて、決めた局数を最後まで指すこと。"""
    env = FakeGameEnv(lose_after=3)
    records, env, _ = run(n_games=4, parallel=4, env=env)
    assert len(records) == 4
    assert all(r.moves == GAME_LENGTH for r in records)
    # やり直した局の分だけ Reset が多い
    assert env.resets == 5
    assert env.states == {}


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
