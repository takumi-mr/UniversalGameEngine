// packages/shared/rules/subGameSchema.ts
//
// メタ系ルールセット（MetaGame / Decathlon / MahjongMatch）の actionSchema で、`subAction` の検証を
// サブゲームのルールセット（の actionSchema）へ委譲するための部品。サブゲームは状態（subGames）で決まるので、
// メタ系の actionSchema は `(state) => schema` の形で書き、その中でこれを使う。
import { z } from "zod";
import type { BaseGameAction, BaseGameState } from "@engine/shared/GameRules";
import { resolveSubGame } from "@engine/shared/rules/subGameResolver";
import { validateClientAction } from "@engine/shared/utils/validateClientAction";

/** サブゲームの参照（MetaGame の SubGameEntry と同じ形。ルールセットは type から都度引く） */
export interface SubGameRef {
  type: string;
  state: BaseGameState;
}

/**
 * `subAction` をサブゲームのスキーマで検証し、通った値（未知のキーを落としたもの）に置き換える zod の transform。
 * サブゲームが見つからない・サブゲームのスキーマを通らないときは失敗にする。
 * サブゲームに actionSchema が無ければ構造の検査（外側で済んでいる）だけになり、そのまま通る。
 *
 *   z.object({ type: z.literal("SUBGAME_ACTION"), subGameId, subAction: z.unknown() })
 *     .transform(delegateSubAction((a) => state.subGames[a.subGameId]))
 */
export const delegateSubAction =
  <T extends { subAction: unknown }>(entryOf: (action: T) => SubGameRef | undefined) =>
  (action: T, ctx: z.RefinementCtx): T & { subAction: BaseGameAction } => {
    const entry = entryOf(action);
    const def = entry ? resolveSubGame(entry.type) : undefined;
    if (!entry || !def) {
      ctx.addIssue({ code: "custom", message: "Unknown sub-game", path: ["subGameId"] });
      return z.NEVER;
    }
    const result = validateClientAction(def.ruleset, action.subAction, entry.state);
    if (!result.ok) {
      ctx.addIssue({ code: "custom", message: result.message, path: ["subAction"] });
      return z.NEVER;
    }
    return { ...action, subAction: result.action };
  };
