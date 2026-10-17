"""自己対戦を複数のプロセスで回す（self_play_pool.py）を、サーバーなしで検証する。

子プロセスは spawn で立つので、環境・評価器の作り方はこのモジュールのクラス（pickle できる）で渡す。
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tests.test_mcts import N_ACTIONS, UniformEvaluator  # noqa: E402
from tests.test_self_play import GAME_LENGTH, FakeGameEnv  # noqa: E402
from uge_rl.mcts import MCTSConfig  # noqa: E402
from uge_rl.self_play_pool import PlaySettings, SelfPlayPool, serialize_weights, split_games  # noqa: E402


class MakeFakeEnv:
    def __call__(self) -> FakeGameEnv:
        return FakeGameEnv()


class BrokenEnv:
    def __call__(self):
        raise RuntimeError("cannot reach the RL server")


class NetEvaluator(UniformEvaluator):
    """重みを読み込める（net を持つ）一様な評価器。読み込んだ重みの値を value に返す。"""

    def __init__(self) -> None:
        self.net = torch.nn.Linear(1, 1, bias=False)

    def evaluate(self, obs_batch, legal_masks):
        priors, _ = super().evaluate(obs_batch, legal_masks)
        return priors, np.full(len(obs_batch), float(self.net.weight.item()), np.float32)


class MakeNetEvaluator:
    def __call__(self) -> NetEvaluator:
        return NetEvaluator()


SETTINGS = PlaySettings(
    n_actions=N_ACTIONS,
    mcts=MCTSConfig(n_simulations=16, batch_size=4),
    parallel=2,
    temp_moves=0,
    max_moves=0,
    use_handles=True,
)


def test_split_games() -> None:
    assert split_games(10, 3) == [4, 3, 3]
    assert split_games(2, 4) == [1, 1]
    assert split_games(0, 2) == []


def test_pool_plays_games_across_processes() -> None:
    with SelfPlayPool(2, MakeFakeEnv(), MakeNetEvaluator(), SETTINGS, seed=0) as pool:
        records = pool.play(5)
        assert len(records) == 5
        for r in records:
            assert r.moves == GAME_LENGTH
            assert len(r.history) == GAME_LENGTH
        # プロセスを使い回して、重みを読み込んでから指せる
        net = torch.nn.Linear(1, 1, bias=False)
        with torch.no_grad():
            net.weight.fill_(0.25)
        assert len(pool.play(3, serialize_weights(net.state_dict()))) == 3


def test_pool_reports_worker_start_failure() -> None:
    pool = SelfPlayPool(2, BrokenEnv(), MakeNetEvaluator(), SETTINGS, seed=0)
    with pytest.raises(RuntimeError, match="cannot reach the RL server"):
        pool.play(2)
    pool.close()
