// 監査ログ: 認証・管理者・拡張機能のリポジトリの操作が残り、管理者だけが GET /audit で読める
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import request from "supertest";
import express from "express";
import auditRoutes from "@engine/backend/routes/audit";
import authRoutes from "@engine/backend/routes/auth";
import adminsRoutes from "@engine/backend/routes/admins";
import { signUserToken } from "@engine/backend/auth/token";
import { userRepo } from "@engine/backend/auth/userStore";
import { InMemoryUserRepository } from "@engine/backend/auth/InMemoryUserRepository";
import { auditRepo, recordAudit } from "@engine/backend/audit/auditStore";
import { InMemoryAuditRepository } from "@engine/backend/audit/InMemoryAuditRepository";
import { authLimiter } from "@engine/backend/rateLimiter";
import { registry } from "@engine/backend/observability/metrics";

const app = express();
app.use(express.json());
app.use("/audit", auditRoutes);
app.use("/auth", authRoutes);
app.use("/admins", adminsRoutes);

if (!(userRepo instanceof InMemoryUserRepository)) throw new Error("expected in-memory repo");
if (!(auditRepo instanceof InMemoryAuditRepository)) throw new Error("expected in-memory audit");
const users: InMemoryUserRepository = userRepo;
const audit: InMemoryAuditRepository = auditRepo;

const as = (userId: string) => ({ Authorization: `Bearer ${signUserToken(userId)}` });
const list = (query: Record<string, string> = {}) =>
  request(app).get("/audit").query(query).set(as("root"));

let prevAdmins: string | undefined;
beforeAll(() => {
  prevAdmins = process.env.ADMIN_USERS;
  process.env.ADMIN_USERS = "root";
});
afterAll(() => {
  if (prevAdmins === undefined) delete process.env.ADMIN_USERS;
  else process.env.ADMIN_USERS = prevAdmins;
});
beforeEach(() => {
  users.clear();
  audit.clear();
  authLimiter.clear();
});

describe("GET /audit", () => {
  test("要ログイン・要管理者", async () => {
    expect((await request(app).get("/audit")).status).toBe(401);
    expect((await request(app).get("/audit").set(as("alice"))).status).toBe(403);
    expect((await list()).status).toBe(200);
  });

  test("登録・ログイン・ログインの失敗・パスワードの変更を残す（パスワードは残さない）", async () => {
    const reg = await request(app)
      .post("/auth/register")
      .send({ username: "alice", password: "password123" });
    expect(reg.status).toBe(201);
    await request(app).post("/auth/login").send({ username: "alice", password: "password123" });
    await request(app).post("/auth/login").send({ username: "Alice", password: "wrong-pass" });
    await request(app)
      .post("/auth/password")
      .set(as("alice"))
      .send({ currentPassword: "password123", newPassword: "password456" });

    const res = await list();
    expect(res.status).toBe(200);
    expect(
      res.body.events.map((e: { action: string; actor: string; outcome: string }) => [
        e.action,
        e.actor,
        e.outcome,
      ]),
    ).toEqual([
      ["auth.password_changed", "alice", "success"],
      ["auth.login_failed", "Alice", "failure"],
      ["auth.login", "alice", "success"],
      ["auth.register", "alice", "success"],
    ]);
    expect(res.body.events[1].detail).toEqual({ code: "INVALID_CREDENTIALS" });
    expect(res.body.events[0].ip).toBeString();
    expect(JSON.stringify(res.body.events)).not.toContain("password123");
    expect(JSON.stringify(res.body.events)).not.toContain("wrong-pass");
  });

  test("管理者の任命・解除を残す", async () => {
    await users.createUser({ username: "bob", passwordHash: "h" });
    expect(
      (await request(app).post("/admins").set(as("root")).send({ username: "bob" })).status,
    ).toBe(201);
    expect((await request(app).delete("/admins/bob").set(as("root"))).status).toBe(204);
    const res = await list({ actor: "ROOT" });
    expect(
      res.body.events.map((e: { action: string; target: unknown }) => [e.action, e.target]),
    ).toEqual([
      ["admin.revoke", { type: "user", id: "bob" }],
      ["admin.grant", { type: "user", id: "bob" }],
    ]);
  });

  test("絞り込みと続き（next を before に入れる）", async () => {
    for (let i = 0; i < 5; i++) {
      await recordAudit(null, { actor: "root", action: "extension.enable", outcome: "success" });
      // 同じミリ秒にならないように
      await Bun.sleep(2);
    }
    await recordAudit(null, { actor: "x", action: "auth.login_failed", outcome: "failure" });

    const failed = await list({ outcome: "failure" });
    expect(failed.body.events).toHaveLength(1);
    expect((await list({ action: "extension.enable" })).body.events).toHaveLength(5);

    const first = await list({ action: "extension.enable", limit: "3" });
    expect(first.body.events).toHaveLength(3);
    expect(first.body.next).toBe(first.body.events[2].at);
    const second = await list({ action: "extension.enable", limit: "3", before: first.body.next });
    expect(second.body.events).toHaveLength(2);
    expect(second.body.next).toBeNull();
  });

  test("不正な絞り込みは 400", async () => {
    expect((await list({ action: "nope" })).body.code).toBe("INVALID_ACTION");
    expect((await list({ outcome: "maybe" })).body.code).toBe("INVALID_OUTCOME");
    expect((await list({ before: "yesterday" })).body.code).toBe("INVALID_BEFORE");
    expect((await list({ limit: "0" })).body.code).toBe("INVALID_LIMIT");
    expect((await list({ limit: "1000" })).body.code).toBe("INVALID_LIMIT");
  });

  test("記録した件数をメトリクスに出す", async () => {
    await recordAudit(null, { actor: "root", action: "repository.add", outcome: "success" });
    const metrics = await registry.metrics();
    expect(metrics).toMatch(
      /uge_audit_events_total\{action="repository.add",outcome="success"\} [1-9]/,
    );
  });
});
