"""局面の評価（リプレイの解析の評価器）。ゲームサーバーの評価の依頼（BotTurn.evaluation_id）に答える値を作る。

ゲームサーバーに返す値は「局面で手番のプレイヤーから見た期待結果」を 勝ち 1 / 引き分け 0.5 / 負け 0 の範囲にしたもの
（内蔵の探索 AI の評価と同じ尺度。サーバー側 `SubmitEvaluationRequest`）。

- AlphaZero: 木探索の根の辺ごとの Q（= W / N、根の手番のプレイヤー視点、-1〜1）と訪問回数 N。
  探索が一度も選ばなかった手は返さない（サーバーは visits 0 = 評価なし として扱う）
- DQN: 合法手ごとの Q 値（-1〜1 に切り詰める）。探索しないので visits は全部 1

学習の報酬は 勝 1 / 負 -1 / 引分 0.5 なので、(v + 1) / 2 で 0〜1 に写すと引き分けは 0.75 になる（目安としての近似）。
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .mcts import Node


class EvaluationUnavailable(Exception):
    """この設定では評価できない（理由はゲームサーバーへ error として返す）。"""


@dataclass
class Evaluation:
    action_ids: list[int]
    values: list[float]
    visits: list[int]


def to_unit(v: np.ndarray) -> np.ndarray:
    """-1〜1 の値（学習の報酬の尺度）を 0〜1（勝ち 1 / 負け 0）にする。範囲外は切り詰める。"""
    return (np.clip(np.asarray(v, dtype=np.float64), -1.0, 1.0) + 1.0) / 2.0


def from_search_root(root: Node) -> Evaluation:
    """木探索の根の辺ごとの統計から評価を作る（一度も訪れていない手は含めない）。"""
    visited = root.N > 0
    ids = root.legal[visited]
    return Evaluation(
        action_ids=[int(a) for a in ids],
        values=[float(v) for v in to_unit(root.Q[visited])],
        visits=[int(n) for n in root.N[visited]],
    )


def from_q_values(q: np.ndarray, legal: np.ndarray) -> Evaluation:
    """DQN の Q 値（行動 ID ごと）から、合法手の評価を作る。"""
    legal = np.asarray(legal, dtype=np.int64)
    return Evaluation(
        action_ids=[int(a) for a in legal],
        values=[float(v) for v in to_unit(np.asarray(q)[legal])],
        visits=[1] * len(legal),
    )
