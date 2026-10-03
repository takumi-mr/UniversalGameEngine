// 管理者の管理 API: ADMIN_USERS の管理者と、管理画面で任命された管理者が他のユーザーを任命・解除できる。
// 任命した管理者は拡張機能の管理 API（requireAdmin）も使え、解除するとすぐ使えなくなる。
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import request from "supertest";
import express from "express";
import adminsRoutes from "@engine/backend/routes/admins";
import authRoutes from "@engine/backend/routes/auth";
import extensionsRoutes from "@engine/backend/routes/extensions";
import { signUserToken } from "@engine/backend/auth/token";
import { newGuestUserId } from "@engine/backend/auth/guest";
import { userRepo } from "@engine/backend/auth/userStore";
import { InMemoryUserRepository } from "@engine/backend/auth/InMemoryUserRepository";

const app = express();
app.use(express.json());
app.use("/admins", adminsRoutes);
app.use("/auth", authRoutes);
app.use("/extensions", extensionsRoutes);

if (!(userRepo instanceof InMemoryUserRepository)) throw new Error("expected in-memory repo");
const users: InMemoryUserRepository = userRepo;

const as = (userId: string) => ({ Authorization: `Bearer ${signUserToken(userId)}` });
const grant = (by: string, username: unknown) =>
  request(app).post("/admins").set(as(by)).send({ username });

let prevAdmins: string | undefined;
beforeAll(() => {
  prevAdmins = process.env.ADMIN_USERS;
  // Ghost はまだ登録していない名前
  process.env.ADMIN_USERS = "Root, ghost";
});
afterAll(() => {
  if (prevAdmins === undefined) delete process.env.ADMIN_USERS;
  else process.env.ADMIN_USERS = prevAdmins;
});
beforeEach(async () => {
  users.clear();
  for (const username of ["root", "Alice", "bob"]) {
    await userRepo.createUser({ username, passwordHash: "h" });
  }
});

describe("Admins API", () => {
  test("要ログイン・要管理者", async () => {
    expect((await request(app).get("/admins")).status).toBe(401);
    expect((await request(app).get("/admins").set(as("alice"))).status).toBe(403);
    expect((await grant("alice", "bob")).status).toBe(403);
    expect((await request(app).get("/admins").set(as("ROOT"))).status).toBe(200);
  });

  test("一覧には ADMIN_USERS の管理者（未登録の名前も）が出る", async () => {
    const res = await request(app).get("/admins").set(as("root"));
    expect(res.body.admins).toEqual([
      { username: "root", source: "env", grantedBy: null, grantedAt: null, registered: true },
      { username: "ghost", source: "env", grantedBy: null, grantedAt: null, registered: false },
    ]);
  });

  test("任命された管理者は他の API も使え、さらに別のユーザーを任命できる", async () => {
    const res = await grant("root", "ALICE");
    expect(res.status).toBe(201);
    expect(res.body.admin).toMatchObject({
      username: "Alice",
      source: "granted",
      grantedBy: "root",
    });

    // プロフィールにも反映される
    const me = await request(app).get("/auth/me").set(as("alice"));
    expect(me.body.isAdmin).toBe(true);
    expect((await request(app).get("/extensions/admin").set(as("alice"))).status).toBe(200);

    expect((await grant("alice", "bob")).status).toBe(201);
    const list = await request(app).get("/admins").set(as("bob"));
    expect(
      list.body.admins.map((a: { username: string; source: string }) => [a.username, a.source]),
    ).toEqual([
      ["root", "env"],
      ["ghost", "env"],
      ["Alice", "granted"],
      ["bob", "granted"],
    ]);

    // もう一度任命しても記録は変わらない
    const again = await grant("bob", "alice");
    expect(again.body.admin.grantedBy).toBe("root");
  });

  test("解除するとすぐ管理者でなくなる", async () => {
    await grant("root", "alice");
    await grant("root", "bob");
    expect((await request(app).delete("/admins/ALICE").set(as("bob"))).status).toBe(204);
    expect((await request(app).get("/admins").set(as("alice"))).status).toBe(403);
    expect((await request(app).get("/extensions/admin").set(as("alice"))).status).toBe(403);
    const me = await request(app).get("/auth/me").set(as("alice"));
    expect(me.body.isAdmin).toBe(false);
  });

  test("任命・解除できないもの", async () => {
    await grant("root", "alice");
    const code = async (req: request.Test) => {
      const res = await req;
      return [res.status, res.body.code];
    };
    expect(await code(grant("root", "nobody"))).toEqual([404, "USER_NOT_FOUND"]);
    expect(await code(grant("root", 42))).toEqual([404, "USER_NOT_FOUND"]);
    expect(await code(grant("root", newGuestUserId()))).toEqual([400, "GUEST_NOT_ALLOWED"]);
    // ADMIN_USERS の管理者は外せない（環境変数で管理する）
    expect(await code(request(app).delete("/admins/root").set(as("alice")))).toEqual([
      409,
      "ENV_ADMIN",
    ]);
    // 自分自身は外せない
    expect(await code(request(app).delete("/admins/alice").set(as("alice")))).toEqual([
      409,
      "CANNOT_REVOKE_SELF",
    ]);
    expect(await code(request(app).delete("/admins/bob").set(as("alice")))).toEqual([
      404,
      "NOT_ADMIN",
    ]);
    expect(await code(request(app).delete("/admins/nobody").set(as("alice")))).toEqual([
      404,
      "USER_NOT_FOUND",
    ]);
  });

  test("ゲストは管理者として扱わない", async () => {
    const guest = newGuestUserId();
    expect((await request(app).get("/admins").set(as(guest))).status).toBe(403);
  });
});
