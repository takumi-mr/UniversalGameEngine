import { beforeEach, describe, expect, test } from "bun:test";
import type { Server } from "socket.io";
import { botRepo } from "@engine/backend/bots/botStore";
import { InMemoryBotRepository } from "@engine/backend/bots/InMemoryBotRepository";
import {
  findBotSeats,
  forfeitOfflineBot,
  startBotPresence,
  sweepBotForfeits,
} from "@engine/backend/bots/presence";
import { BOT_OFFLINE_GRACE_MS } from "@engine/backend/config";
import { createSession, repo, sessions } from "@engine/backend/store/sessionStore";
import { setIoInstance } from "@engine/backend/socket/roomManager";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";

if (!(botRepo instanceof InMemoryBotRepository)) throw new Error("expected in-memory bot repo");
const bots: InMemoryBotRepository = botRepo;

const mockIo = {
  to: () => ({ emit: () => {} }),
  in: () => ({ fetchSockets: async () => [] }),
  local: { in: () => ({ fetchSockets: async () => [] }) },
} as unknown as Server;

const BOT_ID = "11111111-1111-4111-8111-111111111111";

/** 人間 + 登録済みボットの三目並べ。started なら開始済み */
async function makeRoom(gameId: string, started: boolean) {
  const engine = new UniversalEngine(TicTacToeRuleset, {});
  engine.dispatch({ type: "JOIN", playerId: "human" });
  engine.dispatch({ type: "JOIN", playerId: "bot_1_x" });
  if (started) engine.dispatch({ type: "START", playerId: "human" });
  const session = createSession(gameId, engine, "tictactoe");
  session.server.bots.push({ playerId: "bot_1_x", aiType: "grpc_bot", botId: BOT_ID });
  await session.server.commit();
  return session;
}

describe("bots/presence", () => {
  beforeEach(async () => {
    setIoInstance(mockIo);
    bots.clear();
    sessions.clear();
    for (const { gameId } of await repo.listSessions()) await repo.deleteSession(gameId);
  });

  test("startBotPresence でオンラインになり、stop で消えて離席が予約される。再接続で予約は取り消される", async () => {
    const stop = await startBotPresence(BOT_ID);
    expect((await bots.filterOnline([BOT_ID])).has(BOT_ID)).toBe(true);
    // 猶予前は回収されない
    expect(await sweepBotForfeits(Date.now())).toEqual([]);

    await stop();
    expect((await bots.filterOnline([BOT_ID])).has(BOT_ID)).toBe(false);
    expect(await bots.claimDueOfflineForfeits(Date.now() + BOT_OFFLINE_GRACE_MS + 1)).toEqual([
      BOT_ID,
    ]);

    // 再接続すると予約が消える
    await stop(); // 二重呼び出しは無害
    const stop2 = await startBotPresence(BOT_ID);
    await stop2();
    const stop3 = await startBotPresence(BOT_ID);
    expect(await bots.claimDueOfflineForfeits(Date.now() + BOT_OFFLINE_GRACE_MS + 1)).toEqual([]);
    await stop3();
  });

  test("同じボットのストリームが複数本あるときは、最後の 1 本が閉じるまでオンライン", async () => {
    const stopA = await startBotPresence(BOT_ID);
    const stopB = await startBotPresence(BOT_ID);
    await stopA();
    expect((await bots.filterOnline([BOT_ID])).has(BOT_ID)).toBe(true);
    await stopB();
    expect((await bots.filterOnline([BOT_ID])).has(BOT_ID)).toBe(false);
  });

  test("findBotSeats はストアからボットの席を探す", async () => {
    await makeRoom("room_a", true);
    await makeRoom("room_b", false);
    const other = createSession("room_c", new UniversalEngine(TicTacToeRuleset, {}), "tictactoe");
    await other.server.commit();
    const seats = await findBotSeats(BOT_ID);
    expect([...seats.entries()].sort()).toEqual([
      ["room_a", ["bot_1_x"]],
      ["room_b", ["bot_1_x"]],
    ]);
  });

  test("forfeitOfflineBot: 対局中の部屋は敗北で終局、開始前の部屋は席が空く", async () => {
    await makeRoom("playing", true);
    await makeRoom("waiting", false);
    const left = await forfeitOfflineBot(BOT_ID);
    expect(left.sort()).toEqual(["playing", "waiting"]);

    const playing = sessions.get("playing")!.server.engine.getState();
    // 三目並べは LEAVE / RESIGN を持たないので強制終了（離脱した側の負け）
    expect(playing.status).toBe("FINISHED");
    expect(playing.message).toContain("bot_1_x left the game");
    expect(sessions.get("playing")!.server.engine.history.at(-1)?.type).toBe("LEAVE");

    const waiting = sessions.get("waiting")!.server.engine.getState();
    expect(waiting.status).toBe("WAITING");
    expect(Object.values(waiting.players!)).not.toContain("bot_1_x");
    // 何も変わらない部屋では何も起きない
    expect(await forfeitOfflineBot(BOT_ID)).toEqual([]);
  });

  test("sweepBotForfeits は期限の来た予約を回収し、まだオフラインなら離席させる", async () => {
    await makeRoom("playing", true);
    const stop = await startBotPresence(BOT_ID);
    await stop();
    // 猶予内に別インスタンスで再接続していれば何もしない（オンライン印だけ立てて再現）
    await bots.touchOnline(BOT_ID, 10_000);
    expect(await sweepBotForfeits(Date.now() + BOT_OFFLINE_GRACE_MS + 1)).toEqual([]);
    expect(sessions.get("playing")!.server.engine.getState().status).toBe("PLAYING");

    // オフラインのまま期限が来たら離席
    await stop();
    const stop2 = await startBotPresence(BOT_ID);
    await stop2();
    expect(await sweepBotForfeits(Date.now() + BOT_OFFLINE_GRACE_MS + 1)).toEqual([BOT_ID]);
    expect(sessions.get("playing")!.server.engine.getState().status).toBe("FINISHED");
  });
});
