import { expect, test, describe, beforeEach } from "bun:test";
import request from "supertest";
import express from "express";
import jwt from "jsonwebtoken";
import roomsRoutes from "@engine/backend/routes/rooms";
import { sessions, repo, createSession } from "@engine/backend/store/sessionStore";
import { setIoInstance } from "@engine/backend/socket/roomManager";
import { JWT_SECRET } from "@engine/backend/config";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import { ReversiRuleset } from "@engine/ext-reversi/rules/ReversiRuleset";
import type { Server } from "socket.io";

// Mock Socket.IO Server（fetchSockets はクラスタ全体のソケットを返す想定）
const roomSockets = new Map<string, { id: string }[]>([
  ["room1", [{ id: "a" }, { id: "b" }]],
  ["room2", [{ id: "c" }]],
]);
const mockIo = {
  in: (room: string) => ({ fetchSockets: async () => roomSockets.get(room) ?? [] }),
  local: { in: () => ({ fetchSockets: async () => [] }) },
  to: () => ({ emit: () => {} }),
} as unknown as Server;

const app = express();
app.use(express.json());
app.use("/", roomsRoutes);

const authed = () => `Bearer ${jwt.sign({ userId: "user1" }, JWT_SECRET)}`;

describe("Rooms Routes", () => {
  beforeEach(async () => {
    setIoInstance(mockIo);
    sessions.clear();
    for (const { gameId } of await repo.listSessions()) await repo.deleteSession(gameId);

    // セッションはストアに保存されたものが一覧に出る（メモリキャッシュではない）
    const engine1 = new UniversalEngine(TicTacToeRuleset, {});
    engine1.dispatch({ type: "JOIN", playerId: "user1" });
    engine1.dispatch({ type: "JOIN", playerId: "user2" });
    createSession("room1", engine1, "tictactoe");
    await sessions.get("room1")!.server.commit();

    const engine2 = new UniversalEngine(ReversiRuleset, {});
    engine2.dispatch({ type: "JOIN", playerId: "user3" });
    createSession("room2", engine2, "reversi");
    await sessions.get("room2")!.server.commit();

    // gRPC ボットが着席した部屋（外部ボットはこの bots から自分の席を見つける）
    const engine3 = new UniversalEngine(ReversiRuleset, {});
    engine3.dispatch({ type: "JOIN", playerId: "bot_1_abc", slot: "-1" });
    createSession("room3", engine3, "reversi");
    sessions
      .get("room3")!
      .server.addBot({ playerId: "bot_1_abc", aiType: "grpc_bot", name: "grpc_bot 1" });
    await sessions.get("room3")!.server.commit();

    // 別インスタンスで作られた部屋を模す: このインスタンスのキャッシュにはない
    sessions.clear();
  });

  test("GET / should return all rooms", async () => {
    const response = await request(app).get("/").set("Authorization", authed());
    expect(response.status).toBe(200);
    expect(response.body.rooms).toHaveLength(3);
    expect(response.body.rooms).toEqual(
      expect.arrayContaining([
        {
          id: "room1",
          type: "tictactoe",
          playerCount: 2,
          bots: [],
          private: false,
          status: "WAITING",
        },
        {
          id: "room2",
          type: "reversi",
          playerCount: 1,
          bots: [],
          private: false,
          status: "WAITING",
        },
      ]),
    );
  });

  test("GET /my should return rooms the user is in", async () => {
    const token = jwt.sign({ userId: "User1" }, JWT_SECRET);
    const response = await request(app).get("/my").set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.rooms).toHaveLength(1);
    expect(response.body.rooms[0].id).toBe("room1");
  });

  test("GET /my は手番・締切・非同期かを返し、自分の番の部屋を先に並べる", async () => {
    // 非同期対局（1 手 1 日）で user1 の手番の部屋
    const options: Record<string, unknown> = { turnClock: { limitMs: 86_400_000, async: true } };
    const engine = new UniversalEngine(TicTacToeRuleset, options);
    engine.dispatch({ type: "JOIN", playerId: "user2" });
    engine.dispatch({ type: "JOIN", playerId: "user1" });
    engine.dispatch({ type: "START", playerId: "user2", timestamp: 1_000 });
    if (!engine.getState().activePlayers?.includes("user1")) {
      const other = engine.getState().activePlayers![0]!;
      engine.dispatch({ type: "PLACE", index: 0, playerId: other, timestamp: 2_000 });
    }
    createSession("async1", engine, "tictactoe");
    await sessions.get("async1")!.server.commit();

    const response = await request(app).get("/my").set("Authorization", authed());
    expect(response.status).toBe(200);
    const [first, second] = response.body.rooms;
    expect(first).toMatchObject({ id: "async1", status: "PLAYING", async: true, isMyTurn: true });
    expect(first.deadline).toBe(engine.getState().turnClock!.deadline);
    expect(second).toMatchObject({ id: "room1", status: "WAITING", async: false, isMyTurn: false });
  });

  test("GET /my should return 401 without token", async () => {
    const response = await request(app).get("/my");
    expect(response.status).toBe(401);
  });

  test("GET / と GET /:gameType はトークンなし・無効なトークンでは 401", async () => {
    expect((await request(app).get("/")).status).toBe(401);
    expect((await request(app).get("/reversi")).status).toBe(401);
    expect((await request(app).get("/").set("Authorization", "Bearer nope")).status).toBe(401);
  });

  test("GET /:gameType should filter rooms by type and include seated bots", async () => {
    const response = await request(app).get("/reversi").set("Authorization", authed());
    expect(response.status).toBe(200);
    expect(response.body.rooms).toHaveLength(2);
    expect(response.body.rooms).toEqual(
      expect.arrayContaining([
        {
          id: "room2",
          type: "reversi",
          playerCount: 1,
          bots: [],
          private: false,
          status: "WAITING",
        },
        {
          id: "room3",
          type: "reversi",
          playerCount: 0,
          bots: [{ playerId: "bot_1_abc", aiType: "grpc_bot", name: "grpc_bot 1" }],
          private: false,
          status: "WAITING",
        },
      ]),
    );
  });

  test("終局した部屋は空室の掃除まで一覧に残り、status が FINISHED（リプレイを見られる）", async () => {
    const engine = new UniversalEngine(TicTacToeRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "user1" });
    engine.dispatch({ type: "JOIN", playerId: "user2" });
    engine.dispatch({ type: "START", playerId: "user1" });
    const { server } = createSession("done1", engine, "tictactoe");
    await server.commit();
    for (const [player, index] of [
      ["user1", 0],
      ["user2", 3],
      ["user1", 1],
      ["user2", 4],
      ["user1", 2],
    ] as const) {
      expect(await server.dispatchAction(player, { type: "PLACE", index })).toBe(true);
    }
    expect(engine.getState().status).toBe("FINISHED");

    const response = await request(app).get("/tictactoe").set("Authorization", authed());
    expect(response.body.rooms).toContainEqual(
      expect.objectContaining({ id: "done1", status: "FINISHED" }),
    );
    // 記録はリプレイとして読める（部屋が片付けられるまで）
    expect((await repo.loadGameRecord("done1"))?.finalServerSeed).toBeTruthy();
  });
});
