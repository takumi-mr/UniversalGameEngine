// apps/backend/help/hints.ts
//
// 対局画面の「ヒント」: 手番のプレイヤーに、サーバーの探索 AI（mcts）が選んだおすすめの手を返す。
// - 盤面がヒントを描けるゲーム（ui.help.hints）だけ
// - 人間の相手がいない対局（AI・ボットとの対局、1 人用）だけ。人間同士の対局で使うと不公平なので断る
// - AI には対局の AI と同じく「そのプレイヤーから見える情報」だけを渡す（getAiView。見えない札は覗かない）
// - 1 ユーザーあたりの回数を絞る（hintLimiter）。探索は Worker で行い、イベントループを止めない
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import type { IAIPlayer } from "@engine/shared/ai/IAIPlayer";
import { WorkerAIPlayer } from "@engine/backend/ai/WorkerAIPlayer";
import { HINT_THINK_TIME_MS } from "@engine/backend/config";
import { hintLimiter } from "@engine/backend/rateLimiter";
import { sessionDefinition, type GameSession } from "@engine/backend/store/sessionStore";

/** ヒントを出せなかった理由（画面は `help.hint_unavailable.<code>` の文言で出す） */
export type HintUnavailableCode =
  | "NOT_SUPPORTED"
  | "HUMAN_OPPONENT"
  | "NOT_YOUR_TURN"
  | "RATE_LIMITED"
  | "NO_MOVE";

export type HintResult =
  | { ok: true; action: BaseGameAction; version: number }
  | { ok: false; code: HintUnavailableCode };

type HintPlayerFactory = (
  playerId: string,
  gameType: string,
  rulesVersion: string,
) => IAIPlayer<BaseGameState, BaseGameAction>;

const workerHintPlayer: HintPlayerFactory = (playerId, gameType, rulesVersion) =>
  new WorkerAIPlayer(playerId, gameType, "mcts", { rulesVersion, timeLimitMs: HINT_THINK_TIME_MS });

/** 着席している人間（AI・ボットでない席）が playerId のほかにいるか */
export function hasHumanOpponent(session: GameSession, playerId: string): boolean {
  const seats = Object.values(session.server.engine.getState().players ?? {});
  const bots = new Set(session.server.bots.map((b) => b.playerId));
  return seats.some((id) => id !== null && id !== playerId && !bots.has(id));
}

/**
 * playerId へのヒントを考える。createPlayer はテストで差し替える（既定は Worker の MCTS）。
 * 考えている間に局面が進んでいたら、返した version が今の局面と合わないので画面は捨てる
 */
export async function computeHint(
  session: GameSession,
  playerId: string,
  createPlayer: HintPlayerFactory = workerHintPlayer,
): Promise<HintResult> {
  const def = sessionDefinition(session) as AnyGameExtension | undefined;
  if (!def?.ui?.help?.hints) return { ok: false, code: "NOT_SUPPORTED" };

  const { server } = session;
  const state = server.engine.getState();
  const seated = Object.values(state.players ?? {}).includes(playerId);
  if (state.status !== "PLAYING" || !seated || !state.activePlayers?.includes(playerId)) {
    return { ok: false, code: "NOT_YOUR_TURN" };
  }
  if (hasHumanOpponent(session, playerId)) return { ok: false, code: "HUMAN_OPPONENT" };

  const legal = server.engine.getLegalActions(playerId);
  if (legal.length === 0) return { ok: false, code: "NO_MOVE" };
  if (!hintLimiter.tryAcquire(playerId)) return { ok: false, code: "RATE_LIMITED" };

  const version = state.version ?? 0;
  if (legal.length === 1) return { ok: true, action: legal[0]!, version };

  const { view, hiddenInformation } = server.getAiView(playerId);
  const player = createPlayer(playerId, server.gameType, server.rulesVersion);
  try {
    const action = await player.computeNextMove(view, legal, { hiddenInformation });
    return action ? { ok: true, action, version } : { ok: false, code: "NO_MOVE" };
  } finally {
    player.reset?.();
  }
}
