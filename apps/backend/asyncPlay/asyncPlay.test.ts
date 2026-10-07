// apps/backend/asyncPlay/asyncPlay.test.ts
// 非同期対局（1 手 N 日）: 作成時の options → エンジンの持ち時間、締切の予約・時間切れ、手番の通知、
// 誰も居ない部屋を消さないこと、Redis の TTL。
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { sessions, repo, createSession } from "@engine/backend/store/sessionStore";
import { sweepDeadlines } from "@engine/backend/store/deadlineSweeper";
import {
  cleanupDelayFor,
  scheduleRoomCleanup,
  sweepRoomCleanups,
} from "@engine/backend/socket/roomManager";
import { setIoInstance } from "@engine/backend/network/io";
import { engineOptionsFor, sanitizeCreateOptions } from "@engine/backend/gameOptions";
import { registerTurnNotifier, type TurnNotice } from "@engine/backend/asyncPlay/turnNotifier";
import { sessionTtlSec } from "@engine/backend/infra/HybridGameRepository";
import { ASYNC_ROOM_TIMEOUT_MS } from "@engine/backend/config";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { DAY_MS, type BaseGameState } from "@engine/sdk";
import {
  TicTacToeRuleset,
  type TicTacToeAction,
  type TicTacToeState,
} from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import type { InMemoryDummyRepository } from "@engine/backend/infra/InMemoryDummyRepository";
import type { Server } from "socket.io";

const emitted: { room: string; event: string; payload: unknown }[] = [];
const mockIo = {
  in: () => ({ fetchSockets: async () => [] }),
  local: { in: () => ({ fetchSockets: async () => [] }) },
  to: (room: string) => ({
    emit: (event: string, payload: unknown) => emitted.push({ room, event, payload }),
  }),
} as unknown as Server;

const memRepo = repo as unknown as InMemoryDummyRepository<TicTacToeState>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 1 手 days 日の三目並べを 2 人で始める（START は dispatchAction 経由で timestamp が付く） */
async function startAsync(gameId: string, days = 1) {
  const options = engineOptionsFor(sanitizeCreateOptions("tictactoe", { asyncTurnDays: days }));
  const engine = new UniversalEngine<TicTacToeState, TicTacToeAction>(TicTacToeRuleset, options);
  engine.dispatch({ type: "JOIN", playerId: "alice" });
  engine.dispatch({ type: "JOIN", playerId: "bob" });
  engine.dispatch({ type: "START", playerId: "alice", timestamp: Date.now() });
  const { server } = createSession(gameId, engine, "tictactoe");
  await server.commit();
  return server;
}

describe("非同期対局", () => {
  let notices: TurnNotice[] = [];
  let unregister: () => void = () => {};

  beforeEach(async () => {
    setIoInstance(mockIo);
    emitted.length = 0;
    notices = [];
    unregister = registerTurnNotifier((n) => {
      notices.push(n);
    });
    sessions.clear();
    for (const { gameId } of await repo.listSessions()) await repo.deleteSession(gameId);
  });
  afterEach(() => unregister());

  it("asyncTurnDays は選べる日数だけ通り、エンジンの turnClock になる", () => {
    expect(sanitizeCreateOptions("tictactoe", { asyncTurnDays: 3 })).toEqual({ asyncTurnDays: 3 });
    expect(sanitizeCreateOptions("tictactoe", { asyncTurnDays: 4 })).toEqual({});
    expect(sanitizeCreateOptions("tictactoe", { asyncTurnDays: "3" })).toEqual({});
    // エンジンの設定を直接は渡せない
    expect(sanitizeCreateOptions("tictactoe", { turnClock: { limitMs: 1 } })).toEqual({});
    expect(engineOptionsFor({ asyncTurnDays: 2, clientSeed: "x" })).toEqual({
      clientSeed: "x",
      turnClock: { limitMs: 2 * DAY_MS, async: true },
    });
    expect(engineOptionsFor({ clientSeed: "x" })).toEqual({ clientSeed: "x" });
  });

  it("commit は持ち時間の締切を予約し、手番の人にだけ通知する（同じ手番は二度知らせない）", async () => {
    const server = await startAsync("a1");
    const state = server.engine.getState();
    const first = state.activePlayers![0]!;
    expect(memRepo.getScheduledDeadline("a1")).toBe(state.turnClock!.deadline);
    expect(notices).toEqual([
      {
        kind: "turn",
        gameId: "a1",
        gameType: "tictactoe",
        userId: first,
        deadline: state.turnClock!.deadline,
      },
    ]);
    // Socket.IO のユーザーごとのルームにも届く
    expect(emitted.some((e) => e.room === `user:${first}` && e.event === "turn-notification")).toBe(
      true,
    );

    // 状態が変わらない commit（再接続など）では送らない
    await server.commit();
    expect(notices).toHaveLength(1);

    // 手を指すと相手に通知が行く
    expect(await server.dispatchAction(first, { type: "PLACE", index: 4 })).toBe(true);
    const second = server.engine.getState().activePlayers![0]!;
    expect(second).not.toBe(first);
    expect(notices.map((n) => n.userId)).toEqual([first, second]);
    // 知らせた手番はセッション記録に残る（別インスタンスが二度送らない）
    expect((await repo.loadSession("a1"))?.turnNoticeKey).toBe(
      `turn:${server.engine.getState().turnClock!.sequence}`,
    );
  });

  it("締切を過ぎると時間切れで終局し、両方のプレイヤーに終局を知らせる", async () => {
    const server = await startAsync("a2");
    const deadline = server.engine.getState().turnClock!.deadline!;
    expect(await sweepDeadlines(deadline - 1)).toEqual([]);
    await sleep(0);

    // 締切を過ぎた時刻で掃除する（TIMEOUT の timestamp は dispatch 時の Date.now() なので、締切を手前にずらす）
    await repo.scheduleDeadline("a2", 0);
    const saved = await repo.loadSession("a2");
    const past: BaseGameState = {
      ...saved!.state,
      turnClock: { ...saved!.state.turnClock!, deadline: Date.now() - 1 },
    };
    await repo.saveSession("a2", { ...saved!, state: past });
    sessions.clear();

    expect(await sweepDeadlines(Date.now())).toEqual(["a2"]);
    // インメモリのリポジトリは終局したセッションを保存時に捨てるので、このインスタンスのキャッシュで確かめる
    const after = sessions.get("a2")!.server.engine.getState();
    expect(after.status).toBe("FINISHED");
    expect(after.turnClock?.deadline).toBeUndefined();
    expect(
      notices
        .filter((n) => n.kind === "finished")
        .map((n) => n.userId)
        .sort(),
    ).toEqual(["alice", "bob"]);
  });

  it("対局中の非同期対局は誰も居なくても消さない。開始前・終局後は長めに残す", async () => {
    expect(cleanupDelayFor(undefined)).toBe(5 * 60 * 1000);
    expect(cleanupDelayFor({ status: "PLAYING" })).toBe(5 * 60 * 1000);
    const clock = { limitMs: DAY_MS, async: true };
    expect(cleanupDelayFor({ status: "PLAYING", turnClock: clock })).toBeNull();
    expect(cleanupDelayFor({ status: "WAITING", turnClock: clock })).toBe(ASYNC_ROOM_TIMEOUT_MS);
    expect(cleanupDelayFor({ status: "FINISHED", turnClock: clock })).toBe(ASYNC_ROOM_TIMEOUT_MS);

    await startAsync("a3");
    await scheduleRoomCleanup("a3");
    // 予約しない（既に入っていた予約が期限を迎えても消さない）
    await repo.scheduleCleanup("a3", 0);
    expect(await sweepRoomCleanups(Date.now())).toEqual([]);
    expect(await repo.loadSession("a3")).not.toBeNull();
  });

  it("Redis の TTL は非同期対局なら持ち時間 + 7 日", () => {
    expect(sessionTtlSec({ state: { status: "PLAYING" } })).toBe(86400);
    expect(
      sessionTtlSec({
        state: { status: "PLAYING", turnClock: { limitMs: 14 * DAY_MS, async: true } },
      }),
    ).toBe(21 * 86400);
  });
});
