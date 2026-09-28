import { beforeEach, describe, expect, test } from "bun:test";
import request from "supertest";
import express from "express";
import botsRoutes from "@engine/backend/routes/bots";
import { botRepo } from "@engine/backend/bots/botStore";
import { InMemoryBotRepository } from "@engine/backend/bots/InMemoryBotRepository";
import { signUserToken } from "@engine/backend/auth/token";

if (!(botRepo instanceof InMemoryBotRepository)) throw new Error("expected in-memory bot repo");
const bots: InMemoryBotRepository = botRepo;

const app = express();
app.use(express.json());
app.use("/bots", botsRoutes);

const as = (userId: string) => ({ Authorization: `Bearer ${signUserToken(userId)}` });

describe("Bots Routes", () => {
  beforeEach(() => bots.clear());

  test("すべて要ログイン", async () => {
    expect((await request(app).get("/bots")).status).toBe(401);
    expect((await request(app).post("/bots").send({})).status).toBe(401);
  });

  test("POST /bots は 201 でボットとトークンを返し、GET /bots/mine にはトークンが含まれない", async () => {
    const res = await request(app)
      .post("/bots")
      .set(as("alice"))
      .send({ name: "Shogi-kun", gameTypes: ["shogi"], visibility: "public" });
    expect(res.status).toBe(201);
    expect(res.body.token).toMatch(/^ugeb_/);
    expect(res.body.bot).toMatchObject({ name: "Shogi-kun", ownerUserId: "alice", mine: true });

    const mine = await request(app).get("/bots/mine").set(as("alice"));
    expect(mine.status).toBe(200);
    expect(mine.body.bots).toHaveLength(1);
    expect(JSON.stringify(mine.body)).not.toContain("ugeb_");
    expect(JSON.stringify(mine.body)).not.toContain("tokenHash");
  });

  test("GET /bots/game-types はテンソルアダプタのあるゲームだけ返す", async () => {
    const res = await request(app).get("/bots/game-types").set(as("alice"));
    expect(res.status).toBe(200);
    expect(res.body.gameTypes).toEqual(expect.arrayContaining(["reversi", "shogi", "chess", "go"]));
    expect(res.body.gameTypes).not.toContain("tictactoe");
  });

  test("検証エラーは 400 と code", async () => {
    const res = await request(app)
      .post("/bots")
      .set(as("alice"))
      .send({ name: "x", gameTypes: ["nope"] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("BOT_GAME_TYPES_INVALID");
  });

  test("GET /bots?gameType= は公開 + 自分のボット（online 付き）", async () => {
    const pub = await request(app)
      .post("/bots")
      .set(as("alice"))
      .send({ name: "A-pub", gameTypes: ["shogi"], visibility: "public" });
    await request(app)
      .post("/bots")
      .set(as("alice"))
      .send({ name: "A-priv", gameTypes: ["shogi"] });
    await request(app)
      .post("/bots")
      .set(as("bob"))
      .send({ name: "B-priv", gameTypes: ["shogi"] });
    await bots.touchOnline(pub.body.bot.id, 10_000);

    const res = await request(app).get("/bots?gameType=shogi").set(as("bob"));
    expect(res.status).toBe(200);
    const names = (res.body.bots as { name: string; online: boolean; mine: boolean }[])
      .map((b) => `${b.name}:${b.online}:${b.mine}`)
      .sort();
    expect(names).toEqual(["A-pub:true:false", "B-priv:false:true"]);
    expect((await request(app).get("/bots?gameType=chess").set(as("bob"))).body.bots).toEqual([]);
  });

  test("PATCH / POST :id/token / DELETE は所有者だけ", async () => {
    const { bot, token } = (
      await request(app)
        .post("/bots")
        .set(as("alice"))
        .send({ name: "A", gameTypes: ["shogi"] })
    ).body;

    expect(
      (await request(app).patch(`/bots/${bot.id}`).set(as("bob")).send({ name: "x" })).status,
    ).toBe(403);
    const patched = await request(app)
      .patch(`/bots/${bot.id}`)
      .set(as("alice"))
      .send({ visibility: "public" });
    expect(patched.status).toBe(200);
    expect(patched.body.visibility).toBe("public");

    expect((await request(app).post(`/bots/${bot.id}/token`).set(as("bob"))).status).toBe(403);
    const rotated = await request(app).post(`/bots/${bot.id}/token`).set(as("alice"));
    expect(rotated.status).toBe(200);
    expect(rotated.body.token).toMatch(/^ugeb_/);
    expect(rotated.body.token).not.toBe(token);

    expect((await request(app).delete(`/bots/${bot.id}`).set(as("bob"))).status).toBe(403);
    expect((await request(app).delete(`/bots/${bot.id}`).set(as("alice"))).status).toBe(200);
    expect((await request(app).delete(`/bots/${bot.id}`).set(as("alice"))).status).toBe(404);
  });
});
