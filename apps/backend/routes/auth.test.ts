import { expect, test, describe, beforeEach } from "bun:test";
import request from "supertest";
import express from "express";
import authRoutes from "@engine/backend/routes/auth";
import gameRoutes from "@engine/backend/routes/game";
import { userRepo } from "@engine/backend/auth/userStore";
import { InMemoryUserRepository } from "@engine/backend/auth/InMemoryUserRepository";
import { verifyUserToken } from "@engine/backend/auth/token";
import { authLimiter } from "@engine/backend/rateLimiter";
import { AUTH_RATE_LIMIT } from "@engine/backend/config";

const app = express();
app.use(express.json());
app.use("/auth", authRoutes);
app.use("/game", gameRoutes);

const PASSWORD = "correct-horse";

const register = (username: unknown, password: unknown = PASSWORD) =>
  request(app).post("/auth/register").send({ username, password });
const login = (username: unknown, password: unknown = PASSWORD) =>
  request(app).post("/auth/login").send({ username, password });

// テストではインメモリ実装（NODE_ENV=test）。ファイルをまたいで残るので毎回消す
if (!(userRepo instanceof InMemoryUserRepository)) throw new Error("expected in-memory repo");
const users: InMemoryUserRepository = userRepo;

describe("Auth Routes", () => {
  beforeEach(() => {
    users.clear();
    authLimiter.clear();
  });

  test("POST /auth/register はアカウントを作り、そのままログイン状態のトークンを返す", async () => {
    const res = await register("Alice");
    expect(res.status).toBe(201);
    expect(res.body.userId).toBe("Alice");
    // 発行されたトークンは他のエンドポイントの認証に使える（userId = ユーザー名）
    expect(verifyUserToken(res.body.token)).toBe("Alice");

    const me = await request(app).get("/auth/me").set("Authorization", `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.userId).toBe("Alice");
    expect(typeof me.body.createdAt).toBe("string");
  });

  test("POST /auth/register は同名（大文字小文字を無視）を 409 で拒否する", async () => {
    expect((await register("Alice")).status).toBe(201);
    const res = await register("alice");
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("USERNAME_TAKEN");
  });

  test("POST /auth/register は形式の悪い入力を 400 とコードで返す", async () => {
    expect((await register("ab")).body).toMatchObject({ code: "USERNAME_INVALID" });
    expect((await register("has space")).body).toMatchObject({ code: "USERNAME_INVALID" });
    expect((await register(undefined)).body).toMatchObject({ code: "USERNAME_INVALID" });
    expect((await register("SPECTATOR")).body).toMatchObject({ code: "USERNAME_RESERVED" });
    expect((await register("alice", "short")).body).toMatchObject({ code: "PASSWORD_TOO_SHORT" });
    expect(
      (await request(app).post("/auth/register").send({ username: "alice" })).body,
    ).toMatchObject({ code: "PASSWORD_TOO_SHORT" });
    expect((await register("alice", "p".repeat(129))).body).toMatchObject({
      code: "PASSWORD_TOO_LONG",
    });
    expect((await register("ab")).status).toBe(400);
    // 何も作られていない
    expect(await userRepo.findByUsername("alice")).toBeNull();
  });

  test("POST /auth/register はボディが JSON オブジェクトでなくても 400", async () => {
    const res = await request(app)
      .post("/auth/register")
      .set("Content-Type", "application/json")
      .send('"just a string"');
    expect(res.status).toBe(400);
  });

  test("POST /auth/login は正しいパスワードでトークンを返し、ユーザー名の大文字小文字は問わない", async () => {
    await register("Alice");
    const res = await login("ALICE");
    expect(res.status).toBe(200);
    expect(res.body.userId).toBe("Alice");
    expect(verifyUserToken(res.body.token)).toBe("Alice");
  });

  test("POST /auth/login はパスワード違い・未登録・欠落をすべて同じ 401 で返す", async () => {
    await register("Alice");
    const wrong = await login("Alice", "wrong-password");
    const unknown = await login("nobody");
    const missing = await request(app).post("/auth/login").send({ username: "Alice" });
    for (const res of [wrong, unknown, missing]) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("INVALID_CREDENTIALS");
      expect(res.body.token).toBeUndefined();
    }
    expect(wrong.body.error).toBe(unknown.body.error);
  });

  test("パスワードのハッシュはレスポンスにも保存にも平文で残らない", async () => {
    const res = await register("Alice");
    expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
    const user = await userRepo.findByUsername("Alice");
    expect(user!.passwordHash).not.toContain(PASSWORD);
  });

  test("GET /auth/me はトークンなし・無効・アカウント削除後に 401", async () => {
    expect((await request(app).get("/auth/me")).status).toBe(401);
    expect((await request(app).get("/auth/me").set("Authorization", "Bearer bad")).status).toBe(
      401,
    );
    const { token } = (await register("Alice")).body;
    users.clear();
    const res = await request(app).get("/auth/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("ACCOUNT_NOT_FOUND");
  });

  test("ログインで得たトークンで既存の保護エンドポイントを呼べる", async () => {
    const { token } = (await register("Alice")).body;
    // 認証は通り、部屋がないので 404（401 ではない）
    const res = await request(app)
      .get("/game/no-such-game/state")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  test("ログイン / 登録は接続元ごとにレート制限される（429）", async () => {
    for (let i = 0; i < AUTH_RATE_LIMIT; i++) {
      expect((await login("nobody")).status).toBe(401);
    }
    const res = await login("nobody");
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("RATE_LIMITED");
    // 登録も同じ枠
    expect((await register("Alice")).status).toBe(429);
  });

  test("POST /auth/register は guest_ で始まるユーザー名を予約名として拒否する", async () => {
    const res = await register("guest_alice");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("USERNAME_RESERVED");
  });

  test("POST /auth/guest は表示名付きでトークンとゲストIDを発行する", async () => {
    const res = await request(app).post("/auth/guest").send({ displayName: "CustomName" });
    expect(res.status).toBe(201);
    expect(res.body.userId).toMatch(/^guest_[a-f0-9]{12}$/);
    expect(res.body.displayName).toBe("CustomName");
    expect(typeof res.body.token).toBe("string");

    // GET /auth/me でプロフィールと表示名が取れる
    const me = await request(app).get("/auth/me").set("Authorization", `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.userId).toBe(res.body.userId);
    expect(me.body.displayName).toBe("CustomName");
    expect(me.body.isGuest).toBe(true);
  });

  test("POST /auth/guest は表示名未指定ならデフォルト Guest で発行する", async () => {
    const res = await request(app).post("/auth/guest").send({});
    expect(res.status).toBe(201);
    expect(res.body.displayName).toBe("Guest");
  });

  test("POST /auth/guest は不正な表示名（長すぎる/制御文字）を 400 で拒否する", async () => {
    const longRes = await request(app)
      .post("/auth/guest")
      .send({ displayName: "a".repeat(21) });
    expect(longRes.status).toBe(400);
    expect(longRes.body.code).toBe("DISPLAY_NAME_INVALID");

    const ctrlRes = await request(app).post("/auth/guest").send({ displayName: "bad\u0000name" });
    expect(ctrlRes.status).toBe(400);
    expect(ctrlRes.body.code).toBe("DISPLAY_NAME_INVALID");
  });

  test("PATCH /auth/guest は表示名を変更して新しいトークンを返す", async () => {
    const initial = await request(app).post("/auth/guest").send({ displayName: "OldName" });
    const patchRes = await request(app)
      .patch("/auth/guest")
      .set("Authorization", `Bearer ${initial.body.token}`)
      .send({ displayName: "NewName" });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.displayName).toBe("NewName");
    expect(patchRes.body.userId).toBe(initial.body.userId);

    // 新しいトークンで GET /auth/me を呼ぶと NewName が返る
    const me = await request(app)
      .get("/auth/me")
      .set("Authorization", `Bearer ${patchRes.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.displayName).toBe("NewName");
  });

  test("PATCH /auth/guest は登録ユーザーが呼ぶと 403", async () => {
    const user = await register("Alice");
    const res = await request(app)
      .patch("/auth/guest")
      .set("Authorization", `Bearer ${user.body.token}`)
      .send({ displayName: "NewName" });
    expect(res.status).toBe(403);
  });

  const changePassword = (token: string, currentPassword: unknown, newPassword: unknown) =>
    request(app)
      .post("/auth/password")
      .set("Authorization", `Bearer ${token}`)
      .send({ currentPassword, newPassword });

  test("POST /auth/password は今のパスワードを確かめて変更し、新しいパスワードでログインできる", async () => {
    const { token } = (await register("Alice")).body;
    const res = await changePassword(token, PASSWORD, "new-password-1");
    expect(res.status).toBe(204);
    expect((await login("Alice")).status).toBe(401);
    expect((await login("Alice", "new-password-1")).status).toBe(200);
  });

  test("POST /auth/password は今のパスワードが違えば 401、新しいパスワードが短ければ 400 で、変更しない", async () => {
    const { token } = (await register("Alice")).body;
    const wrong = await changePassword(token, "wrong-password", "new-password-1");
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe("INVALID_CREDENTIALS");
    const short = await changePassword(token, PASSWORD, "short");
    expect(short.status).toBe(400);
    expect(short.body.code).toBe("PASSWORD_TOO_SHORT");
    expect((await login("Alice")).status).toBe(200);
  });

  test("POST /auth/password はゲストには 403、トークンなしは 401", async () => {
    const guest = await request(app).post("/auth/guest").send({});
    expect((await changePassword(guest.body.token, "x", "new-password-1")).status).toBe(403);
    const anon = await request(app)
      .post("/auth/password")
      .send({ currentPassword: PASSWORD, newPassword: "new-password-1" });
    expect(anon.status).toBe(401);
  });
});
