// apps/backend/routes/replays.test.ts
// リプレイ記録は終局するまで返さない（対局中の記録には初期状態・サーバーシード・全アクションが入っている）
import { expect, test, describe, beforeEach } from "bun:test";
import request from "supertest";
import express from "express";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "@engine/backend/config";
import replaysRoutes from "@engine/backend/routes/replays";
import {
  sessions,
  repo,
  createSession,
  SocketGameServer,
} from "@engine/backend/store/sessionStore";
import { setIoInstance } from "@engine/backend/socket/roomManager";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import type { Server } from "socket.io";

const mockIo = {
  to: () => ({ emit: () => {} }),
  in: () => ({ fetchSockets: async () => [] }),
  local: { in: () => ({ fetchSockets: async () => [] }) },
} as unknown as Server;

const app = express();
app.use("/replays", replaysRoutes);

const authed = () => `Bearer ${jwt.sign({ userId: "viewer" }, JWT_SECRET)}`;

describe("Replay Routes", () => {
  beforeEach(async () => {
    setIoInstance(mockIo);
    sessions.clear();
    for (const { gameId } of await repo.listSessions()) await repo.deleteSession(gameId);
  });

  test("GET /replays/:gameId は終局するまで 404 を返し、終局後は記録を返す", async () => {
    // 1 手ごとに記録へ追記させ、対局中でも記録が存在する状況を作る
    const original = SocketGameServer.replayFlushSize;
    SocketGameServer.replayFlushSize = 1;
    try {
      const engine = new UniversalEngine(TicTacToeRuleset, {});
      engine.dispatch({ type: "JOIN", playerId: "p1" });
      engine.dispatch({ type: "JOIN", playerId: "p2" });
      engine.dispatch({ type: "START", playerId: "p1" });
      const { server } = createSession("r1", engine, "tictactoe");
      await server.commit();
      expect(await server.dispatchAction("p1", { type: "PLACE", index: 0 })).toBe(true);

      // 記録はあるが、対局中は返さない
      expect(await repo.loadGameRecord("r1")).not.toBeNull();
      expect((await request(app).get("/replays/r1").set("Authorization", authed())).status).toBe(
        404,
      );

      // p1 が上段を揃えて終局
      for (const [player, index] of [
        ["p2", 3],
        ["p1", 1],
        ["p2", 4],
        ["p1", 2],
      ] as const) {
        expect(await server.dispatchAction(player, { type: "PLACE", index })).toBe(true);
      }
      expect(server.engine.getState().status).toBe("FINISHED");

      const response = await request(app).get("/replays/r1").set("Authorization", authed());
      expect(response.status).toBe(200);
      expect(response.body.gameId).toBe("r1");
      // 記録にはゲームタイプとルールのバージョンが残る
      expect(response.body.gameType).toBe("tictactoe");
      expect(response.body.rulesVersion).toBe("1.0.0");
      expect(response.body.finalServerSeed).toBeTruthy();
      expect(response.body.actions.length).toBe(8); // JOIN ×2 + START + 5 手
    } finally {
      SocketGameServer.replayFlushSize = original;
    }
  });

  test("GET /replays/:gameId は記録のルールのメジャーが今のルールと違えば 409 を返す", async () => {
    const engine = new UniversalEngine(TicTacToeRuleset, {});
    const chunk = {
      initialState: engine.getState(),
      serverSeedHash: "h",
      clientSeed: "c",
      fromVersion: 0,
      actions: [],
      stateHashes: [],
      finalServerSeed: "s",
    };
    await repo.appendGameRecord("rv1", { ...chunk, gameType: "tictactoe", rulesVersion: "1.2.0" });
    await repo.appendGameRecord("rv2", { ...chunk, gameType: "tictactoe", rulesVersion: "2.0.0" });
    await repo.appendGameRecord("rv3", { ...chunk, gameType: "not_installed" });

    const ok = await request(app).get("/replays/rv1").set("Authorization", authed());
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ gameType: "tictactoe", rulesVersion: "1.2.0" });

    const incompatible = await request(app).get("/replays/rv2").set("Authorization", authed());
    expect(incompatible.status).toBe(409);
    expect(incompatible.body).toMatchObject({
      recordedVersion: "2.0.0",
      installedVersion: "1.0.0",
    });

    const missing = await request(app).get("/replays/rv3").set("Authorization", authed());
    expect(missing.status).toBe(409);
    expect(missing.body.error).toBe("Game is not installed");
  });

  test("GET /replays/:gameId は存在しない記録に 404 を返す", async () => {
    expect((await request(app).get("/replays/nope").set("Authorization", authed())).status).toBe(
      404,
    );
  });

  test("GET /replays/:gameId はトークンなし・無効なトークンでは 401 を返す", async () => {
    expect((await request(app).get("/replays/nope")).status).toBe(401);
    expect(
      (await request(app).get("/replays/nope").set("Authorization", "Bearer nope")).status,
    ).toBe(401);
  });

  test("プライベートの部屋の記録は、その対局に着席したプレイヤーにだけ返す", async () => {
    const engine = new UniversalEngine(TicTacToeRuleset, {});
    await repo.appendGameRecord("private1", {
      initialState: engine.getState(),
      gameType: "tictactoe",
      rulesVersion: "1.0.0",
      private: true,
      serverSeedHash: "h",
      clientSeed: "c",
      fromVersion: 0,
      actions: [
        { type: "JOIN", playerId: "alice" },
        { type: "JOIN", playerId: "bob" },
      ],
      stateHashes: [],
      finalServerSeed: "s",
    });
    const as = (userId: string) => `Bearer ${jwt.sign({ userId }, JWT_SECRET)}`;

    const player = await request(app).get("/replays/private1").set("Authorization", as("bob"));
    expect(player.status).toBe(200);
    expect(player.body.private).toBe(true);
    // 着席していない人には、無いものとして返す（あることも教えない）
    const outsider = await request(app).get("/replays/private1").set("Authorization", as("eve"));
    expect(outsider.status).toBe(404);
    const analyze = await request(app)
      .post("/replays/private1/analyze")
      .set("Authorization", as("eve"))
      .send({ positions: [{ step: 0 }] });
    expect(analyze.status).toBe(404);
  });
});
