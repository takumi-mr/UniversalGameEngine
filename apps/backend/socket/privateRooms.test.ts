// apps/backend/socket/privateRooms.test.ts
// プライベートの部屋（作成時に private）を、本物の Socket.io サーバーとクライアントで確かめる:
// 作成者にだけ PIN が返る / 一覧には鍵つきで出る / PIN が無い・違うと入れない / 正しい PIN で着席して対局できる /
// 入っていない人のチャットは届かない
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import request from "supertest";
import { Server } from "socket.io";
import { io as connect, type Socket } from "socket.io-client";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "@engine/backend/config";
import { setupSocketIO } from "@engine/backend/socket";
import { repo, sessions } from "@engine/backend/store/sessionStore";
import { roomPinLimiter } from "@engine/backend/rateLimiter";
import roomsRoutes from "@engine/backend/routes/rooms";
import gameRoutes from "@engine/backend/routes/game";

let httpServer: HttpServer;
let io: Server;
let url: string;
const clients: Socket[] = [];

const tokenFor = (userId: string) => jwt.sign({ userId }, JWT_SECRET);

async function client(userId: string): Promise<Socket> {
  const socket = connect(url, {
    auth: { token: tokenFor(userId) },
    transports: ["websocket"],
    forceNew: true,
  });
  clients.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", reject);
  });
  return socket;
}

/** 次に届くイベントを待つ（届かなければ失敗） */
function next<T>(socket: Socket, event: string, timeoutMs = 3000): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event}`)), timeoutMs);
    socket.once(event, (...args: T[]) => {
      clearTimeout(timer);
      resolve(args);
    });
  });
}

/** 一定時間イベントが届かないこと */
function none(socket: Socket, event: string, ms = 300): Promise<boolean> {
  return new Promise((resolve) => {
    const onEvent = () => resolve(false);
    socket.once(event, onEvent);
    setTimeout(() => {
      socket.off(event, onEvent);
      resolve(true);
    }, ms);
  });
}

async function createRoom(owner: Socket, isPrivate: boolean) {
  const created = next<unknown>(owner, "game-created");
  owner.emit("request-create-game", { type: "tictactoe", private: isPrivate });
  const [gameId, extra] = await created;
  return { gameId: gameId as string, pin: (extra as { pin?: string } | undefined)?.pin };
}

beforeAll(async () => {
  httpServer = createServer();
  io = new Server(httpServer);
  setupSocketIO(io);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const c of clients) c.close();
  // 残っている接続を切ってから閉じる（切らないと close が接続の終わりを待ち続ける）
  httpServer.closeAllConnections();
  await io.close();
});

beforeEach(async () => {
  for (const c of clients.splice(0)) c.close();
  roomPinLimiter.clear();
  sessions.clear();
  for (const { gameId } of await repo.listSessions()) await repo.deleteSession(gameId);
});

describe("プライベートの部屋", () => {
  test("作成者にだけ PIN が返り、一覧には鍵つき（PIN は無し）で出る", async () => {
    const owner = await client("owner");
    const { gameId, pin } = await createRoom(owner, true);
    expect(pin).toMatch(/^\d{6}$/);

    const app = express().use("/rooms", roomsRoutes);
    const list = await request(app)
      .get("/rooms/tictactoe")
      .set("Authorization", `Bearer ${tokenFor("someone")}`);
    const room = list.body.rooms.find((r: { id: string }) => r.id === gameId);
    expect(room.private).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain(pin);

    // 公開の部屋には PIN が無い
    const open = await createRoom(owner, false);
    expect(open.pin).toBeUndefined();
  });

  test("PIN が無い・違うと入れず、正しい PIN で着席して対局が始まる。作成者は PIN 無しで入れる", async () => {
    const owner = await client("owner");
    const { gameId, pin } = await createRoom(owner, true);
    const ownerInfo = next<{ private?: boolean; pin?: string }>(owner, "room-info");
    owner.emit("join-game", gameId);
    const [info] = await ownerInfo;
    expect(info).toMatchObject({ private: true, pin });

    const guest = await client("guest");
    const denied1 = next<{ code: string }>(guest, "join-denied");
    guest.emit("join-game", gameId);
    expect((await denied1)[0]).toMatchObject({ gameId, code: "PIN_REQUIRED" });

    const denied2 = next<{ code: string }>(guest, "join-denied");
    guest.emit("join-game", gameId, { pin: pin === "000000" ? "111111" : "000000" });
    expect((await denied2)[0].code).toBe("PIN_INVALID");
    // 入れなかったので、部屋の配信も届かない
    expect(await none(guest, "state-update")).toBe(true);

    const joined = next<{ status: string; players: Record<string, string> }>(guest, "state-update");
    guest.emit("join-game", gameId, { pin });
    const [state] = await joined;
    expect(Object.values(state.players)).toEqual(expect.arrayContaining(["owner", "guest"]));

    // 着席したので、次からは PIN 無しで入り直せる（再接続）
    const again = next(guest, "room-info");
    guest.emit("join-game", gameId);
    await again;
  });

  test("観戦も PIN が要り、部屋に入っていない人のチャットは届かない", async () => {
    const owner = await client("owner");
    const { gameId, pin } = await createRoom(owner, true);
    owner.emit("join-game", gameId);
    await next(owner, "room-info");

    const spectator = await client("watcher");
    const denied = next<{ code: string }>(spectator, "join-denied");
    spectator.emit("join-game", gameId, { asSpectator: true });
    expect((await denied)[0].code).toBe("PIN_REQUIRED");

    // 入っていない人がチャットを送っても、部屋には届かない
    spectator.emit("send-chat", { gameId, message: "hello?", channel: "public" });
    expect(await none(owner, "chat-message")).toBe(true);

    // PIN で観戦に入れば話せる
    spectator.emit("join-game", gameId, { asSpectator: true, pin });
    await next(spectator, "room-info");
    const chat = next<{ message: string }>(owner, "chat-message");
    spectator.emit("send-chat", { gameId, message: "hi", channel: "public" });
    expect((await chat)[0].message).toBe("hi");
  });

  test("GET /game/:id/state はプライベートの部屋では作成者・プレイヤーだけ", async () => {
    const owner = await client("owner");
    const { gameId } = await createRoom(owner, true);
    const app = express().use("/game", gameRoutes);
    const as = (userId: string) => `Bearer ${tokenFor(userId)}`;
    expect(
      (await request(app).get(`/game/${gameId}/state`).set("Authorization", as("owner"))).status,
    ).toBe(200);
    const outsider = await request(app)
      .get(`/game/${gameId}/state`)
      .set("Authorization", as("eve"));
    expect(outsider.status).toBe(403);
    expect(outsider.body.code).toBe("PRIVATE_ROOM");
  });
});
