// apps/backend/help/hints.test.ts
// ヒント（computeHint）と、拒否した手の理由（dispatchActionWithReason）
import { beforeEach, describe, expect, it } from "bun:test";
import type { Server } from "socket.io";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { IAIPlayer } from "@engine/shared/ai/IAIPlayer";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import { ReversiRuleset } from "@engine/ext-reversi/rules/ReversiRuleset";
import { setIoInstance } from "@engine/backend/network/io";
import { createSession, repo, sessions } from "@engine/backend/store/sessionStore";
import { hintLimiter } from "@engine/backend/rateLimiter";
import { computeHint } from "@engine/backend/help/hints";

const mockIo = {
  in: () => ({ fetchSockets: async () => [] }),
  local: { in: () => ({ fetchSockets: async () => [] }) },
  to: () => ({ emit: () => {} }),
} as unknown as Server;

const newTicTacToe = () => {
  const engine = new UniversalEngine(TicTacToeRuleset, {});
  engine.dispatch({ type: "JOIN", playerId: "p1" });
  engine.dispatch({ type: "JOIN", playerId: "p2" });
  engine.dispatch({ type: "START", playerId: "p1" });
  return engine;
};

/** 渡された局面と合法手を記録し、最後の合法手を選ぶ AI */
function fakePlayer() {
  const calls: { state: BaseGameState; legal: BaseGameAction[]; hidden?: boolean }[] = [];
  let resets = 0;
  const player: IAIPlayer<BaseGameState, BaseGameAction> = {
    name: "fake",
    playerId: "p1",
    async computeNextMove(state, legal, options) {
      calls.push({ state, legal, hidden: options?.hiddenInformation });
      return legal[legal.length - 1] ?? null;
    },
    reset: () => void resets++,
  };
  return { factory: () => player, calls, resets: () => resets };
}

describe("dispatchActionWithReason", () => {
  beforeEach(async () => {
    setIoInstance(mockIo);
    sessions.clear();
    for (const { gameId } of await repo.listSessions()) await repo.deleteSession(gameId);
  });

  it("ルールセットの explainInvalidAction の理由を返す", async () => {
    const { server } = createSession("r1", newTicTacToe(), "tictactoe");
    await server.commit();
    expect(await server.dispatchActionWithReason("p1", { type: "PLACE", index: 4 })).toEqual({
      ok: true,
    });
    await server.dispatchActionWithReason("p2", { type: "PLACE", index: 0 });
    expect(await server.dispatchActionWithReason("p1", { type: "PLACE", index: 4 })).toEqual({
      ok: false,
      rejection: { scope: "game", code: "OCCUPIED" },
    });
  });

  it("理由が無ければ共通の理由（手番でない・着席していない・形が不正）", async () => {
    const { server } = createSession("r2", newTicTacToe(), "tictactoe");
    await server.commit();
    expect(await server.dispatchActionWithReason("p2", { type: "PLACE", index: 1 })).toEqual({
      ok: false,
      rejection: { scope: "engine", code: "NOT_YOUR_TURN" },
    });
    expect(await server.dispatchActionWithReason("guest", { type: "PLACE", index: 1 })).toEqual({
      ok: false,
      rejection: { scope: "engine", code: "NOT_SEATED" },
    });
    expect(await server.dispatchActionWithReason("p1", { type: "PLACE", index: 99 })).toEqual({
      ok: false,
      rejection: { scope: "engine", code: "MALFORMED" },
    });
    // dispatchAction は今までどおり boolean
    expect(await server.dispatchAction("p1", { type: "PLACE", index: 1 })).toBe(true);
  });
});

describe("computeHint", () => {
  beforeEach(async () => {
    setIoInstance(mockIo);
    sessions.clear();
    hintLimiter.clear();
    for (const { gameId } of await repo.listSessions()) await repo.deleteSession(gameId);
  });

  /** p2 を AI の席にした三目並べ */
  const vsAi = (id: string) => {
    const session = createSession(id, newTicTacToe(), "tictactoe");
    session.server.bots = [{ playerId: "p2", aiType: "random" }];
    return session;
  };

  it("AI との対局で手番なら、見える局面と合法手から AI が選んだ手を返す", async () => {
    const session = vsAi("h1");
    const ai = fakePlayer();
    const result = await computeHint(session, "p1", ai.factory);
    expect(result).toEqual({
      ok: true,
      action: { type: "PLACE", index: 8, playerId: "p1" } as BaseGameAction,
      version: session.server.engine.getState().version ?? 0,
    });
    expect(ai.calls[0]!.legal).toHaveLength(9);
    expect(ai.calls[0]!.hidden).toBe(false);
    // 使い終えた AI（Worker）は片付ける
    expect(ai.resets()).toBe(1);
  });

  it("人間の相手がいる・手番でない・対応していないゲームでは出さない", async () => {
    const ai = fakePlayer();
    const pvp = createSession("h2", newTicTacToe(), "tictactoe");
    expect(await computeHint(pvp, "p1", ai.factory)).toEqual({
      ok: false,
      code: "HUMAN_OPPONENT",
    });
    expect(await computeHint(vsAi("h3"), "p2", ai.factory)).toEqual({
      ok: false,
      code: "NOT_YOUR_TURN",
    });
    expect(await computeHint(vsAi("h4"), "guest", ai.factory)).toEqual({
      ok: false,
      code: "NOT_YOUR_TURN",
    });

    const engine = new UniversalEngine(ReversiRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "p1" });
    engine.dispatch({ type: "JOIN", playerId: "p2" });
    engine.dispatch({ type: "START", playerId: "p1" });
    const noHints = createSession("h5", engine, "reversi_3d");
    expect(await computeHint(noHints, "p1", ai.factory)).toEqual({
      ok: false,
      code: "NOT_SUPPORTED",
    });
    expect(ai.calls).toHaveLength(0);
  });

  it("回数を超えると断る", async () => {
    const session = vsAi("h6");
    const ai = fakePlayer();
    let last;
    for (let i = 0; i < 20; i++) last = await computeHint(session, "p1", ai.factory);
    expect(last).toEqual({ ok: false, code: "RATE_LIMITED" });
  });
});
