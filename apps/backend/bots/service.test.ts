import { beforeEach, describe, expect, test } from "bun:test";
import { botRepo } from "@engine/backend/bots/botStore";
import { InMemoryBotRepository } from "@engine/backend/bots/InMemoryBotRepository";
import {
  BotError,
  authenticateBotToken,
  deleteBot,
  listBotsFor,
  listMyBots,
  registerBot,
  resolveBotForSeat,
  rotateBotToken,
  updateBot,
} from "@engine/backend/bots/service";
import { BOTS_PER_USER_LIMIT } from "@engine/backend/config";
import { evaluatorPresenceKey } from "@engine/backend/bots/evaluation";

if (!(botRepo instanceof InMemoryBotRepository)) throw new Error("expected in-memory bot repo");
const bots: InMemoryBotRepository = botRepo;

const errorCode = async (p: Promise<unknown>) => {
  try {
    await p;
    return undefined;
  } catch (err) {
    return err instanceof BotError ? { code: err.code, status: err.status } : err;
  }
};

describe("bots/service", () => {
  beforeEach(() => bots.clear());

  test("registerBot はトークンを 1 回だけ返し、レコードにはハッシュしか残らない", async () => {
    const { bot, token } = await registerBot("alice", {
      name: "  Shogi-kun ",
      gameTypes: ["SHOGI", "shogi", "chess"],
      visibility: "public",
    });
    expect(token.startsWith("ugeb_")).toBe(true);
    expect(bot).toMatchObject({
      name: "Shogi-kun",
      ownerUserId: "alice",
      gameTypes: ["shogi", "chess"],
      visibility: "public",
      online: false,
      mine: true,
    });
    const record = await bots.findById(bot.id);
    expect(record!.tokenHash).not.toContain(token);
    expect(JSON.stringify(bot)).not.toContain("tokenHash");
    // 既定は private
    const { bot: priv } = await registerBot("alice", { name: "p", gameTypes: ["reversi"] });
    expect(priv.visibility).toBe("private");
  });

  test("registerBot の検証: 名前・ゲームタイプ・公開範囲・上限", async () => {
    expect(await errorCode(registerBot("a", { name: "", gameTypes: ["shogi"] }))).toEqual({
      code: "BOT_NAME_INVALID",
      status: 400,
    });
    expect(
      await errorCode(registerBot("a", { name: "x".repeat(33), gameTypes: ["shogi"] })),
    ).toEqual({ code: "BOT_NAME_INVALID", status: 400 });
    expect(await errorCode(registerBot("a", { name: "b", gameTypes: [] }))).toEqual({
      code: "BOT_GAME_TYPES_INVALID",
      status: 400,
    });
    expect(await errorCode(registerBot("a", { name: "b", gameTypes: ["no_such_game"] }))).toEqual({
      code: "BOT_GAME_TYPES_INVALID",
      status: 400,
    });
    // テンソルアダプタのないゲームは gRPC ボットが指せない
    expect(await errorCode(registerBot("a", { name: "b", gameTypes: ["tictactoe"] }))).toEqual({
      code: "BOT_GAME_TYPES_INVALID",
      status: 400,
    });
    expect(
      await errorCode(registerBot("a", { name: "b", gameTypes: ["shogi"], visibility: "friends" })),
    ).toEqual({ code: "BOT_VISIBILITY_INVALID", status: 400 });
    for (let i = 0; i < BOTS_PER_USER_LIMIT; i++) {
      await registerBot("a", { name: `b${i}`, gameTypes: ["shogi"] });
    }
    expect(await errorCode(registerBot("a", { name: "one more", gameTypes: ["shogi"] }))).toEqual({
      code: "BOT_LIMIT_REACHED",
      status: 409,
    });
  });

  test("listBotsFor は公開ボット + 自分のボットを返し、他人の非公開は見えない。gameType で絞れる", async () => {
    const { bot: alicePub } = await registerBot("alice", {
      name: "A-pub",
      gameTypes: ["shogi"],
      visibility: "public",
    });
    const { bot: alicePriv } = await registerBot("alice", {
      name: "A-priv",
      gameTypes: ["shogi", "chess"],
    });
    const { bot: bobPub } = await registerBot("bob", {
      name: "B-pub",
      gameTypes: ["chess"],
      visibility: "public",
    });
    await registerBot("bob", { name: "B-priv", gameTypes: ["shogi"] });

    const forAlice = await listBotsFor("alice");
    expect(forAlice.map((b) => b.name).sort()).toEqual(["A-priv", "A-pub", "B-pub"]);
    expect(forAlice.find((b) => b.id === bobPub.id)!.mine).toBe(false);
    expect(forAlice.find((b) => b.id === alicePriv.id)!.mine).toBe(true);

    const shogiForBob = await listBotsFor("bob", "SHOGI");
    expect(shogiForBob.map((b) => b.name).sort()).toEqual(["A-pub", "B-priv"]);
    expect((await listBotsFor("carol", "chess")).map((b) => b.name)).toEqual(["B-pub"]);

    // online はオンライン印から
    await bots.touchOnline(alicePub.id, 10_000);
    expect((await listBotsFor("carol", "shogi"))[0]).toMatchObject({
      id: alicePub.id,
      online: true,
    });
    expect((await listMyBots("alice")).map((b) => b.online)).toEqual([true, false]);

    // evaluator は評価を受け付けるオンライン印から（オンラインでなければ立たない）
    expect((await listBotsFor("carol", "shogi"))[0]!.evaluator).toBe(false);
    await bots.touchOnline(evaluatorPresenceKey(alicePub.id), 10_000);
    expect((await listBotsFor("carol", "shogi"))[0]!.evaluator).toBe(true);
    await bots.setOffline(alicePub.id);
    expect((await listBotsFor("carol", "shogi"))[0]!.evaluator).toBe(false);
  });

  test("updateBot / rotateBotToken / deleteBot は所有者だけ", async () => {
    const { bot, token } = await registerBot("alice", { name: "A", gameTypes: ["shogi"] });
    expect(await errorCode(updateBot("bob", bot.id, { name: "hacked" }))).toEqual({
      code: "BOT_FORBIDDEN",
      status: 403,
    });
    expect(await errorCode(updateBot("alice", "nope", { name: "x" }))).toEqual({
      code: "BOT_NOT_FOUND",
      status: 404,
    });
    const updated = await updateBot("alice", bot.id, { visibility: "public", gameTypes: ["go"] });
    expect(updated).toMatchObject({ visibility: "public", gameTypes: ["go"], name: "A" });

    expect(await errorCode(rotateBotToken("bob", bot.id))).toEqual({
      code: "BOT_FORBIDDEN",
      status: 403,
    });
    const newToken = await rotateBotToken("alice", bot.id);
    expect(newToken).not.toBe(token);
    expect(await authenticateBotToken(token)).toBeNull();
    expect((await authenticateBotToken(newToken))?.id).toBe(bot.id);

    expect(await errorCode(deleteBot("bob", bot.id))).toEqual({
      code: "BOT_FORBIDDEN",
      status: 403,
    });
    await deleteBot("alice", bot.id);
    expect(await bots.findById(bot.id)).toBeNull();
    expect(await authenticateBotToken(newToken)).toBeNull();
  });

  test("authenticateBotToken はボットトークンの形式でなければ null", async () => {
    await registerBot("alice", { name: "A", gameTypes: ["shogi"] });
    expect(await authenticateBotToken("eyJhbGciOi.jwt.token")).toBeNull();
    expect(await authenticateBotToken("ugeb_wrong")).toBeNull();
  });

  test("resolveBotForSeat: 存在・公開範囲・対応ゲーム・オンラインの順に確かめる", async () => {
    const { bot } = await registerBot("alice", { name: "A", gameTypes: ["shogi"] });
    expect(await resolveBotForSeat("nope", "alice", "shogi")).toEqual({ error: "BOT_NOT_FOUND" });
    expect(await resolveBotForSeat(bot.id, "bob", "shogi")).toEqual({ error: "BOT_PRIVATE" });
    expect(await resolveBotForSeat(bot.id, "alice", "chess")).toEqual({
      error: "BOT_UNSUPPORTED_GAME",
    });
    expect(await resolveBotForSeat(bot.id, "alice", "SHOGI")).toEqual({ error: "BOT_OFFLINE" });
    await bots.touchOnline(bot.id, 10_000);
    const ok = await resolveBotForSeat(bot.id, "alice", "shogi");
    expect("bot" in ok && ok.bot.id).toBe(bot.id);
    // 公開すれば他人も座らせられる
    await updateBot("alice", bot.id, { visibility: "public" });
    expect("bot" in (await resolveBotForSeat(bot.id, "bob", "shogi"))).toBe(true);
  });
});
