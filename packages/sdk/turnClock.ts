// packages/sdk/turnClock.ts
//
// 手番の締切の読み方。締切は 2 種類ある:
//   - state.turnDeadline : ルールセットが自分で決める締切（麻雀の鳴きの受付時間など）
//   - state.turnClock    : 部屋の持ち時間（1 手 N 日の非同期対局など）。エンジンが管理する
// ホスト（締切の予約・カウントダウン）とエンジン（TIMEOUT の判定）は、どちらも早い方を締切として扱う。
import type { BaseGameState } from "@engine/sdk/GameRules";

/** 1 時間（ms） */
export const HOUR_MS = 60 * 60 * 1000;
/** 1 日（ms）。非同期対局の持ち時間の単位 */
export const DAY_MS = 24 * HOUR_MS;

/** 今の手番の締切（epoch ms）。ルールセットの turnDeadline と部屋の持ち時間の早い方。無ければ undefined */
export function effectiveDeadline(
  state: Pick<BaseGameState, "turnDeadline" | "turnClock">,
): number | undefined {
  const own = state.turnDeadline;
  const clock = state.turnClock?.deadline;
  if (own === undefined) return clock;
  if (clock === undefined) return own;
  return Math.min(own, clock);
}

/** 非同期対局（日単位の持ち時間で、接続していなくても続く対局）か */
export function isAsyncGame(state: Pick<BaseGameState, "turnClock">): boolean {
  return state.turnClock?.async === true;
}
