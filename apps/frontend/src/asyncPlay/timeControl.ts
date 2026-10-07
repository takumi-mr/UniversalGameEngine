// apps/frontend/src/asyncPlay/timeControl.ts
//
// 非同期対局（1 手 N 日）の画面側の部品: 選べる日数と、締切までの残り時間の分解。
// 日数はサーバーの検疫（apps/backend/config.ts の ASYNC_TURN_DAY_CHOICES）と一致させる。
// 部屋作成時に options.asyncTurnDays として送ると、サーバーがエンジンの持ち時間（state.turnClock）にする。

/** 非同期対局で選べる 1 手あたりの持ち時間（日） */
export const ASYNC_TURN_DAY_CHOICES = [1, 2, 3, 5, 7, 14] as const;

/** 部屋作成の options に入れるキー */
export const ASYNC_TURN_DAYS_OPTION = "asyncTurnDays";

export interface Remaining {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  /** 合計（ms。0 以上） */
  totalMs: number;
}

/** 締切までの残り時間（過ぎていれば 0） */
export function remainingUntil(deadline: number, now: number): Remaining {
  const totalMs = Math.max(0, deadline - now);
  // 1 分未満は秒のカウントダウンなので切り上げ（0s になった瞬間が締切）。それ以上は切り捨てで見せる
  // （23:59:59 を「残り 1 日 0 時間」と出さない）
  const totalSeconds = totalMs < 60_000 ? Math.ceil(totalMs / 1000) : Math.floor(totalMs / 1000);
  return {
    days: Math.floor(totalSeconds / 86_400),
    hours: Math.floor((totalSeconds % 86_400) / 3_600),
    minutes: Math.floor((totalSeconds % 3_600) / 60),
    seconds: totalSeconds % 60,
    totalMs,
  };
}

type Translate = (key: string, params?: Record<string, unknown>) => string;

/**
 * 残り時間の短い表示。1 日以上なら「残り N 日 M 時間」、1 時間以上なら「残り N 時間 M 分」、1 分以上なら「残り N 分 M 秒」、
 * それ未満は従来どおり秒（「42s」）
 */
export function formatRemaining(r: Remaining, t: Translate): string {
  if (r.days > 0) return t("common.async_play.remaining_days", { d: r.days, h: r.hours });
  if (r.hours > 0) return t("common.async_play.remaining_hours", { h: r.hours, m: r.minutes });
  if (r.minutes > 0)
    return t("common.async_play.remaining_minutes", { m: r.minutes, s: r.seconds });
  return `${r.seconds}s`;
}
