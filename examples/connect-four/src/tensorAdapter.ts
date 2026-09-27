// 強化学習・外部ボット用の変換（任意）。状態を自分視点の数値配列に、合法手を 0 始まりの行動 ID にする。
// ルールと同じくフロントでもバックエンドでも動くので、SDK 以外に依存しない。
import type { IAITensorAdapter } from "@takumi-mr/uge-sdk";
import {
  COLUMNS,
  ConnectFourRuleset,
  type ConnectFourAction,
  type ConnectFourState,
} from "./rules";

/**
 * 観測: 盤の 42 マス（row-major、上の行から）。自分の石 = 1、相手の石 = -1、空き = 0。
 * 行動: actionId = 石を落とす列（0〜6）
 */
export const ConnectFourTensorAdapter: IAITensorAdapter<ConnectFourState, ConnectFourAction> = {
  encodeState: (state, playerId) => {
    const mine = (["1", "2"] as const).find((seat) => state.players?.[seat] === playerId);
    return state.board.flat().map((cell) => (cell === null ? 0 : cell === mine ? 1 : -1));
  },

  // 合法手（getLegalActions）と 1 対 1 に対応させる。投了は行動空間に含めない
  encodeLegalActions: (state, playerId) =>
    ConnectFourRuleset.getLegalActions(state, playerId).flatMap((a) =>
      a.type === "DROP" ? [a.col] : [],
    ),

  decodeAction: (_state, actionId, playerId) => {
    if (!Number.isInteger(actionId) || actionId < 0 || actionId >= COLUMNS) {
      throw new Error(`Invalid Connect Four actionId: ${actionId}`);
    }
    return { type: "DROP", col: actionId, playerId };
  },
};
