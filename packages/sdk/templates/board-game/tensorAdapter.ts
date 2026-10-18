// 強化学習・外部ボット用の変換（任意）。状態を自分視点の数値配列に、合法手を 0 始まりの行動 ID にする。
// ルールと同じくフロントでもバックエンドでも動くので、@engine/sdk 以外に依存しない。
//
// どちらの席でも「自分の駒が下から上へ進む」向きに揃える（席 "2" は盤を 180° 回して見る）と、
// 同じネットワークで両方の席を学習できる。
import type { IAITensorAdapter } from "@engine/sdk";
import {
  BreakthroughRuleset,
  CELLS,
  SIZE,
  seatOf,
  xOf,
  yOf,
  type BreakthroughAction,
  type BreakthroughState,
} from "./rules";

/** 自分の向きのマス（席 "2" は 180° 回す。2 回回すと元に戻る） */
const view = (index: number, flipped: boolean) => (flipped ? CELLS - 1 - index : index);

/** 方向の数（左斜め前・前・右斜め前） */
const DIRECTIONS = 3;

/**
 * 観測: 自分の向きの盤 CELLS マス（自分の駒 = 1、相手の駒 = -1、空き = 0）。
 * 行動: actionId = 自分の向きの移動元 × 3 + 方向（0 = 左斜め前、1 = 前、2 = 右斜め前）。CELLS × 3 通り
 */
export const BreakthroughTensorAdapter: IAITensorAdapter<BreakthroughState, BreakthroughAction> = {
  encodeState: (state, playerId) => {
    const seat = seatOf(state, playerId);
    const flipped = seat === "2";
    return Array.from({ length: CELLS }, (_, i) => {
      const piece = state.board[view(i, flipped)];
      return piece === null ? 0 : piece === seat ? 1 : -1;
    });
  },

  // 合法手（getLegalActions）と 1 対 1 に対応させる。投了は行動空間に含めない
  encodeLegalActions: (state, playerId) => {
    const flipped = seatOf(state, playerId) === "2";
    return BreakthroughRuleset.getLegalActions(state, playerId).flatMap((a) => {
      if (a.type !== "MOVE") return [];
      const from = view(a.from, flipped);
      const to = view(a.to, flipped);
      return [from * DIRECTIONS + (xOf(to) - xOf(from) + 1)];
    });
  },

  decodeAction: (state, actionId, playerId) => {
    const flipped = seatOf(state, playerId) === "2";
    const from = Math.floor(actionId / DIRECTIONS);
    const x = xOf(from) + (actionId % DIRECTIONS) - 1;
    const y = yOf(from) - 1;
    if (
      !Number.isInteger(actionId) ||
      actionId < 0 ||
      from >= CELLS ||
      x < 0 ||
      x >= SIZE ||
      y < 0
    ) {
      throw new Error(`Invalid Breakthrough actionId: ${actionId}`);
    }
    return {
      type: "MOVE",
      from: view(from, flipped),
      to: view(y * SIZE + x, flipped),
      playerId,
    };
  },
};
