// packages/shared/seats.ts
//
// 席の数の伝え方。ルールセットの席（state.players の枠）は getInitialState(options) が決める。
// 人数を変えられるゲームは、ホストのカスタムマッチと同じ書き方（options.playersConfig の長さ = 席の数）で人数を受け取る。
// 解析・学習・テスト・適合性テストなど、ホスト以外の道具も同じ書き方で人数を伝える（道具ごとに違う渡し方をすると、
// 「その道具のときだけ席が足りない」ゲームを見逃す）。
import type { BaseGameState } from "@engine/sdk";

/**
 * 席の数を count にして getInitialState に渡す options。
 * 呼び出し側がすでに playersConfig を持っていればそのまま使う（スロットごとの種別を指定している）。
 */
export function withSeatCount<T extends Record<string, unknown>>(
  options: T | undefined,
  count: number,
): T & { playersConfig: unknown[] } {
  const base = (options ?? {}) as T;
  // 席の無いゲーム（人数 0）には何も足さない
  if (count <= 0) return base as T & { playersConfig: unknown[] };
  if (Array.isArray(base.playersConfig)) return base as T & { playersConfig: unknown[] };
  return { ...base, playersConfig: Array.from({ length: count }, () => "human") };
}

/** 席の枠の数。席の概念が無いゲーム（パズルなど）は undefined */
export function seatCountOf(state: BaseGameState): number | undefined {
  return state.players ? Object.keys(state.players).length : undefined;
}

/**
 * 席が足りないときの説明。道具が「n 人を着席させたいのに座れない」と言うときに添えて、原因（ルールセットが作った席の数）と
 * 直し方を示す。
 */
export function seatShortageHint(state: BaseGameState, players: number): string {
  const seats = seatCountOf(state) ?? 0;
  return (
    `the ruleset created ${seats} seat(s) for ${players} player(s). ` +
    "getInitialState(options) decides the seats: size them from options.playersConfig.length " +
    "(what the host's custom match and these tools pass), or from the game's own seat-count createOption " +
    `(then pass it, e.g. --option seats=${players})`
  );
}
