// packages/extension-builder/playground/session.ts
//
// プレイグラウンドの対局。テストの道具（TestMatch）でサーバーと同じ経路を通して手を指す。
// 対局の設定と「指した手の記録（steps）」を sessionStorage に残し、ビルドし直したとき（とページを読み込み直したとき）に
// 新しいルールで最初から指し直して同じ局面に戻す（ルールが変わって指し直せなくなったら、そこまでで止める）。
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { AnyGameExtension } from "@engine/sdk/ui";
import { createSearchPlayer } from "@engine/shared/ai/createSearchPlayer";
import { RandomPlayer } from "@engine/shared/ai/AIPlayer/RandomPlayer";
import type { IAIPlayer } from "@engine/shared/ai/IAIPlayer";
import { TestMatch, type TestRejection } from "@engine/extension-builder/testing";

/** 席の種類 */
export type SeatKind = "human" | "random" | "mcts";

export interface MatchSetup {
  type: string;
  seats: { id: string; kind: SeatKind }[];
  seed: string;
  /** 部屋作成時の options（検疫済み） */
  options: Record<string, unknown>;
  /** 部屋の持ち時間（ms）。0 なら無し */
  turnLimitMs: number;
}

/** 指した手の記録（指し直しに使う） */
export type Step =
  | { kind: "act"; playerId: string; action: Record<string, unknown>; now: number }
  | { kind: "timeout"; now: number };

export interface StoredSession {
  setup: MatchSetup;
  steps: Step[];
}

const STORAGE_KEY = "uge-playground-session";

export function saveSession(session: StoredSession): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // 保存できない環境（プライベートモードなど）では、読み込み直すと最初からになるだけ
  }
}

export function loadSession(): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}

export type PlaygroundMatch = TestMatch<BaseGameState, BaseGameAction>;

export function createMatch(ext: AnyGameExtension, setup: MatchSetup): PlaygroundMatch {
  return new TestMatch(ext.ruleset, {
    players: setup.seats.map((s) => s.id),
    seed: setup.seed,
    options: setup.options,
    ...(setup.turnLimitMs > 0 ? { turnClock: { limitMs: setup.turnLimitMs } } : {}),
  });
}

export interface ReplayResult {
  match: PlaygroundMatch;
  /** 指し直せた手 */
  steps: Step[];
  /** 指し直せなかった手（ルールが変わった等）。あれば、その手と理由 */
  failed?: { index: number; step: Step; reason: string };
}

/** 設定から対局を作り、記録した手を指し直す */
export function replaySession(ext: AnyGameExtension, session: StoredSession): ReplayResult {
  const match = createMatch(ext, session.setup);
  const steps: Step[] = [];
  for (const [index, step] of session.steps.entries()) {
    try {
      match.now = step.now;
      if (step.kind === "timeout") {
        if (match.timeout().length === 0) throw new Error("nobody timed out");
      } else {
        const result = match.tryAct(step.playerId, step.action);
        if (!result.ok) throw new Error(`${result.rejection.scope}/${result.rejection.code}`);
      }
      steps.push(step);
    } catch (err) {
      return {
        match: rebuildUpTo(ext, session.setup, steps),
        steps,
        failed: { index, step, reason: err instanceof Error ? err.message : String(err) },
      };
    }
  }
  return { match, steps };
}

/** 途中で失敗したときは、そこまでの手で作り直す（失敗した手の副作用を残さない） */
function rebuildUpTo(ext: AnyGameExtension, setup: MatchSetup, steps: Step[]): PlaygroundMatch {
  return replaySession(ext, { setup, steps }).match;
}

/** 合法手（playerId 付き）から、クライアントが送る形（playerId / timestamp を除く）にする */
export function toClientAction(action: BaseGameAction): Record<string, unknown> {
  const { playerId: _p, timestamp: _t, ...rest } = action;
  return rest;
}

/** 席の AI。ホストと同じく、見えない情報があるときは AI 視点の局面を渡す */
export function createSeatAi(
  ext: AnyGameExtension,
  kind: Exclude<SeatKind, "human">,
  playerId: string,
  hiddenInformation: boolean,
): IAIPlayer<BaseGameState, BaseGameAction> {
  if (kind === "random") return new RandomPlayer(playerId, "Random", 300);
  return createSearchPlayer(ext, "mcts", playerId, hiddenInformation, { timeLimitMs: 700 }).player;
}

/** 拒否の理由の文言のキー（ゲームの理由は games.<type>.rejections.<code>） */
export function rejectionKey(type: string, rejection: TestRejection): string | null {
  return rejection.scope === "game" ? `games.${type}.rejections.${rejection.code}` : null;
}
