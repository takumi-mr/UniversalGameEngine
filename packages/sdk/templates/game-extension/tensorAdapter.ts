// 強化学習・外部ボット用の変換（任意）。状態を自分視点の数値配列に、合法手を 0 始まりの行動 ID にする。
// ルールと同じくフロントでもバックエンドでも動くので、@engine/sdk 以外に依存しない。
import type { IAITensorAdapter } from "@engine/sdk";
import { MAX_TAKE, NimRuleset, type NimAction, type NimState } from "./rules";

/** 観測: [残りの石の数, 自分の手番なら 1 / 相手なら 0]。行動: actionId = 取る数 - 1（0〜MAX_TAKE-1） */
export const NimTensorAdapter: IAITensorAdapter<NimState, NimAction> = {
  encodeState: (state, playerId) => [
    state.stones,
    state.players?.[state.turn] === playerId ? 1 : 0,
  ],

  // 合法手（getLegalActions）と 1 対 1 に対応させる。投了は行動空間に含めない
  encodeLegalActions: (state, playerId) =>
    NimRuleset.getLegalActions(state, playerId).flatMap((a) =>
      a.type === "TAKE" ? [a.count - 1] : [],
    ),

  decodeAction: (_state, actionId, playerId) => {
    if (!Number.isInteger(actionId) || actionId < 0 || actionId >= MAX_TAKE) {
      throw new Error(`Invalid Nim actionId: ${actionId}`);
    }
    return { type: "TAKE", count: actionId + 1, playerId };
  },
};
