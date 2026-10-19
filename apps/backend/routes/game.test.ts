import { expect, test, describe, beforeEach } from "bun:test";
import request from "supertest";
import express from "express";
import jwt from "jsonwebtoken";
import gameRoutes from "@engine/backend/routes/game";
import { sessions, repo, createSession } from "@engine/backend/store/sessionStore";
import { setIoInstance } from "@engine/backend/socket/roomManager";
import { JWT_SECRET } from "@engine/backend/config";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import type { Server } from "socket.io";

// Mock Socket.IO Server
const mockIo = {
  to: () => ({ emit: () => {} }),
  in: () => ({ fetchSockets: async () => [] }),
  local: { in: () => ({ fetchSockets: async () => [] }) },
} as unknown as Server;

const app = express();
app.use(express.json());
app.use("/", gameRoutes);

describe("Game Routes", () => {
  beforeEach(async () => {
    setIoInstance(mockIo);
    sessions.clear();
    for (const { gameId } of await repo.listSessions()) await repo.deleteSession(gameId);

    // 2 人着席済み・PLAYING の三目並べをストアに保存しておく
    const engine = new UniversalEngine(TicTacToeRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "user1" });
    engine.dispatch({ type: "JOIN", playerId: "user2" });
    engine.dispatch({ type: "START", playerId: "user1" });
    createSession("game1", engine, "tictactoe");
    await sessions.get("game1")!.server.commit();
  });

  test("POST /:gameId/leave は対局中の離脱を敗北（強制終了）として扱い、席は空けない", async () => {
    const token = jwt.sign({ userId: "user1" }, JWT_SECRET);
    const response = await request(app)
      .post("/game1/leave")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    const engine = sessions.get("game1")!.server.engine;
    const state = engine.getState();
    expect(state.status).toBe("FINISHED");
    expect(state.message).toContain("user1 left the game");
    expect(state.players![1]).toBe("user1");
    expect(engine.history.at(-1)?.type).toBe("LEAVE");
    // 終局しても部屋（セッション記録）は空室の掃除まで残り（一覧からリプレイを見られる）、
    // リプレイ記録に LEAVE まで残る
    expect((await repo.loadSession("game1"))?.state.status).toBe("FINISHED");
    const record = await repo.loadGameRecord("game1");
    expect(record?.actions.at(-1)?.type).toBe("LEAVE");
    // 空いた席がないので第三者は座れない
    expect(engine.dispatch({ type: "JOIN", playerId: "stranger" })).toBe(false);
  });

  test("POST /:gameId/leave は開始前なら席を空ける", async () => {
    const engine = new UniversalEngine(TicTacToeRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "user1" });
    createSession("game2", engine, "tictactoe");
    await sessions.get("game2")!.server.commit();

    const token = jwt.sign({ userId: "user1" }, JWT_SECRET);
    const response = await request(app)
      .post("/game2/leave")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(engine.getState().players![1]).toBeNull();
    expect(engine.getState().status).toBe("WAITING");
    const saved = await repo.loadSession("game2");
    expect(saved?.state.players![1]).toBeNull();
  });

  test("POST /:gameId/leave は着席していないユーザーには 400 を返す", async () => {
    const token = jwt.sign({ userId: "stranger" }, JWT_SECRET);
    const response = await request(app)
      .post("/game1/leave")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(400);
  });

  test("POST /:gameId/leave should return 404 for unknown game", async () => {
    const token = jwt.sign({ userId: "user1" }, JWT_SECRET);
    const response = await request(app).post("/nope/leave").set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(404);
  });

  test("GET /:gameId/state should return current state", async () => {
    const token = jwt.sign({ userId: "user1" }, JWT_SECRET);
    const response = await request(app).get("/game1/state").set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.state.status).toBe("PLAYING");
  });

  test("GET /:gameId/state should restore a session that is not cached locally", async () => {
    // 別インスタンスで作られた対局を模す
    sessions.clear();
    const token = jwt.sign({ userId: "user1" }, JWT_SECRET);
    const response = await request(app).get("/game1/state").set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.state.status).toBe("PLAYING");
    expect(sessions.has("game1")).toBe(true);
  });

  test("POST /:gameId/action should update game state", async () => {
    const token = jwt.sign({ userId: "user1" }, JWT_SECRET);
    const response = await request(app)
      .post("/game1/action")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "PLACE", index: 0 });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.state.board[0]).toBe(1);
  });

  test("POST /:gameId/action should return 400 for invalid action", async () => {
    const token = jwt.sign({ userId: "user2" }, JWT_SECRET); // It's user1's turn
    const response = await request(app)
      .post("/game1/action")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "PLACE", index: 0 });

    expect(response.status).toBe(400);
    expect(response.body.error).toBeDefined();
  });
});
