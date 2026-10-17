// リプレイの解析: 局面は記録から組み立て、手番のプレイヤーから見た全合法手の評価を返す
import { expect, test, describe } from "bun:test";
import request from "supertest";
import express from "express";
import jwt from "jsonwebtoken";
import { ANALYZE_BUILTIN_POSITIONS_PER_MIN, JWT_SECRET } from "@engine/backend/config";
import { analyzeLimiters } from "@engine/backend/rateLimiter";
import { repo } from "@engine/backend/store/sessionStore";
import { registerBot } from "@engine/backend/bots/service";
import replaysRoutes from "@engine/backend/routes/replays";
import {
  analyzePositions,
  botEvaluator,
  builtinEvaluator,
  type AnalyzePlayerFactory,
} from "@engine/backend/replays/analyze";
import { MCTSPlayer } from "@engine/shared/ai/AIPlayer/MCTSPlayer";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import type { BaseGameAction, BaseGameState, GameRecord, GameRuleset } from "@engine/sdk";

/** p1 が上段をそろえて勝つ記録（JOIN ×2 + START + 5 手） */
function record(): GameRecord<BaseGameState, BaseGameAction> {
  const engine = new UniversalEngine(TicTacToeRuleset, { clientSeed: "c", serverSeed: "s" });
  engine.dispatch({ type: "JOIN", playerId: "p1" });
  engine.dispatch({ type: "JOIN", playerId: "p2" });
  engine.dispatch({ type: "START" });
  for (const [playerId, index] of [
    ["p1", 0],
    ["p2", 3],
    ["p1", 1],
    ["p2", 4],
    ["p1", 2],
  ] as const) {
    engine.dispatch({ type: "PLACE", index, playerId });
  }
  return {
    ...engine.getGameRecord("a1"),
    gameType: "tictactoe",
    rulesVersion: "1.0.0",
  } as unknown as GameRecord<BaseGameState, BaseGameAction>;
}

const place = (index: number, playerId: string) =>
  ({ type: "PLACE", index, playerId }) as BaseGameAction;

/** Worker を使わず、シード固定の MCTS で評価する */
const mcts: AnalyzePlayerFactory = (playerId) => {
  const player = new MCTSPlayer<BaseGameState, BaseGameAction>(
    playerId,
    TicTacToeRuleset as unknown as GameRuleset<BaseGameState, BaseGameAction>,
    { iterations: 600, seed: 1 },
  );
  return {
    analyzeMoves: (state, legal, options) => player.analyzeMoves(state, legal, options),
    reset: () => {},
  };
};

describe("analyzePositions", () => {
  test("勝ちが見える局面では、勝つ手の評価が他より高い", async () => {
    // 本線の 7 手目（p1:0, p2:3, p1:1, p2:4 の後）= p1 は 2 に置けば勝ち
    const [res] = (await analyzePositions(record(), [{ step: 7 }], builtinEvaluator(mcts)))!;
    if (!res.ok || res.terminal || !res.supported) throw new Error("unexpected");
    expect(res.actor).toBe("p1");
    const value = (index: number) =>
      res.moves.find((m) => (m.action as unknown as { index: number }).index === index)!.value;
    expect(value(2)).toBeGreaterThan(0.95);
    expect(value(2)).toBeGreaterThan(value(8));
  });

  test("終局の局面・範囲外の局面・指せない分岐を区別する", async () => {
    const results = (await analyzePositions(
      record(),
      [
        { step: 8 },
        { step: 99 },
        { step: 7, branch: [place(0, "p1")] },
        { step: 5, branch: [place(8, "p1")] },
      ],
      builtinEvaluator(mcts),
    ))!;
    expect(results[0]).toEqual({ ok: true, terminal: true });
    expect(results[1]).toEqual({ ok: false, code: "BAD_POSITION" });
    expect(results[2]).toEqual({ ok: false, code: "BAD_POSITION" });
    expect(results[3]).toMatchObject({ ok: true, terminal: false, actor: "p2" });
  });

  test("評価を返せない AI は supported: false", async () => {
    const none: AnalyzePlayerFactory = () => ({ analyzeMoves: async () => null, reset: () => {} });
    const [res] = (await analyzePositions(record(), [{ step: 3 }], builtinEvaluator(none)))!;
    expect(res).toMatchObject({ ok: true, terminal: false, supported: false });
  });

  test("ボットの評価器には、マスクしていない局面・手番の人から見た局面・合法手を渡す", async () => {
    const calls: { playerId: string; gameType: string; masked: unknown }[] = [];
    const evaluator = botEvaluator("bot-1", async (input) => {
      calls.push({
        playerId: input.playerId,
        gameType: input.gameType,
        masked: input.maskedState.status,
      });
      return [{ action: place(4, "p1"), value: 1, visits: 1 }];
    });
    const [res] = (await analyzePositions(record(), [{ step: 3 }], evaluator))!;
    expect(calls).toEqual([{ playerId: "p1", gameType: "tictactoe", masked: "PLAYING" }]);
    expect(res).toMatchObject({ ok: true, supported: true, actor: "p1" });
  });

  test("評価器が答えなかったら、その局面は EVALUATOR_FAILED にし、残りは試さない", async () => {
    let calls = 0;
    const evaluator = botEvaluator("bot-1", async () => {
      calls++;
      throw new Error("timeout");
    });
    const results = (await analyzePositions(
      record(),
      [{ step: 3 }, { step: 4 }, { step: 8 }],
      evaluator,
    ))!;
    expect(calls).toBe(1);
    expect(results).toEqual([
      { ok: false, code: "EVALUATOR_FAILED" },
      { ok: false, code: "EVALUATOR_FAILED" },
      { ok: true, terminal: true },
    ]);
  });

  test("ゲームタイプの無い記録・入っていないゲームは null", async () => {
    expect(await analyzePositions({ ...record(), gameType: undefined }, [{ step: 0 }])).toBeNull();
    expect(await analyzePositions({ ...record(), gameType: "nope" }, [{ step: 0 }])).toBeNull();
  });
});

describe("POST /replays/:gameId/analyze", () => {
  const app = express();
  app.use("/replays", replaysRoutes);
  const authed = () => `Bearer ${jwt.sign({ userId: "viewer" }, JWT_SECRET)}`;

  test("認証が要る・不正な body は 400・無い記録は 404", async () => {
    expect((await request(app).post("/replays/x/analyze").send({})).status).toBe(401);
    const post = (body: unknown) =>
      request(app)
        .post("/replays/x/analyze")
        .set("Authorization", authed())
        .send(body as object);
    expect((await post({})).status).toBe(400);
    expect((await post({ positions: [] })).status).toBe(400);
    expect((await post({ positions: [{ step: -1 }] })).status).toBe(400);
    expect(
      (await post({ positions: Array.from({ length: 17 }, () => ({ step: 0 })) })).status,
    ).toBe(400);
    expect((await post({ positions: [{ step: 0 }] })).status).toBe(404);
    expect((await post({ positions: [{ step: 0 }], evaluator: "gpt" })).status).toBe(400);
    expect((await post({ positions: [{ step: 0 }], evaluator: "bot:../x" })).status).toBe(400);
  });

  test("レート制限は依頼の回数ではなく局面の数で数える（評価器の種類ごとの枠）", async () => {
    const rec = record();
    await repo.appendGameRecord("analyze-rate", {
      initialState: rec.initialState,
      serverSeedHash: rec.serverSeedHash,
      clientSeed: rec.clientSeed,
      fromVersion: 0,
      actions: rec.actions,
      stateHashes: [],
      finalServerSeed: rec.finalServerSeed,
      gameType: "tictactoe",
      rulesVersion: "1.0.0",
    });
    analyzeLimiters.builtin.clear();
    try {
      // 内蔵 AI の枠を残り 1 局面にする: 2 局面の依頼は 429、計上もしない
      expect(
        analyzeLimiters.builtin.tryAcquireMany("viewer", ANALYZE_BUILTIN_POSITIONS_PER_MIN - 1),
      ).toBe(true);
      const res = await request(app)
        .post("/replays/analyze-rate/analyze")
        .set("Authorization", authed())
        .send({ positions: [{ step: 8 }, { step: 8 }] });
      expect(res.status).toBe(429);
      expect(res.body.code).toBe("RATE_LIMITED");
      // 残り 1 局面（終局の局面なので探索しない）は通る
      const ok = await request(app)
        .post("/replays/analyze-rate/analyze")
        .set("Authorization", authed())
        .send({ positions: [{ step: 8 }] });
      expect(ok.status).toBe(200);
      expect(ok.body.results).toEqual([{ ok: true, terminal: true }]);
    } finally {
      analyzeLimiters.builtin.clear();
    }
  });

  test("評価器のボットは、存在し・そのゲームに対応し・評価を受け付けて待ち受けていること（409 と理由）", async () => {
    const rec = record();
    await repo.appendGameRecord("analyze-bot", {
      initialState: rec.initialState,
      serverSeedHash: rec.serverSeedHash,
      clientSeed: rec.clientSeed,
      fromVersion: 0,
      actions: rec.actions,
      stateHashes: [],
      finalServerSeed: rec.finalServerSeed,
      gameType: "tictactoe",
      rulesVersion: "1.0.0",
    });
    const reversiBot = (await registerBot("viewer", { name: "R", gameTypes: ["reversi"] })).bot;
    const post = (evaluator: string) =>
      request(app)
        .post("/replays/analyze-bot/analyze")
        .set("Authorization", authed())
        .send({ positions: [{ step: 3 }], evaluator });
    const missing = await post("bot:00000000-0000-0000-0000-000000000000");
    expect(missing.status).toBe(409);
    expect(missing.body.code).toBe("BOT_NOT_FOUND");
    const unsupported = await post(`bot:${reversiBot.id}`);
    expect(unsupported.status).toBe(409);
    expect(unsupported.body.code).toBe("BOT_UNSUPPORTED_GAME");
  });
});
