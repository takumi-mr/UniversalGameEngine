// apps/backend/socket/roomManager.ts
//
// ルームの在室管理と空室クリーンアップ。
// クリーンアップの予約はプロセス内の setTimeout ではなくリポジトリ（Redis の ZSET / インメモリ）に置き、
// 各インスタンスが定期的に「期限の来た予約」を取り出して掃除する。これにより
//   - 予約したインスタンスが落ちても別のインスタンスが掃除する
//   - 在室判定はクラスタ全体のソケット数で行うので、別インスタンスに人が居る部屋を消さない
import { isAsyncGame, type BaseGameState } from "@engine/sdk";
import {
  repo,
  EMPTY_ROOM_TIMEOUT,
  destroySession,
  ensureSession,
} from "@engine/backend/store/sessionStore";
import { ASYNC_ROOM_TIMEOUT_MS } from "@engine/backend/config";
import { streamManager } from "@engine/backend/network/StreamManager";
import { getIoInstance, setIoInstance, countRoomSockets } from "@engine/backend/network/io";

export { setIoInstance, getIoInstance };

/** 予約を確認する間隔 */
export const CLEANUP_SWEEP_INTERVAL = 15 * 1000;

/**
 * 誰も居なくなった部屋を消すまでの時間。null なら消さない。
 * 非同期対局（turnClock.async）は対局中なら消さず（締切が来れば時間切れで終わる）、
 * 開始前（相手待ち）・終局後は ASYNC_ROOM_TIMEOUT_MS だけ残す
 */
export const cleanupDelayFor = (state: BaseGameState | undefined): number | null => {
  if (!state || !isAsyncGame(state)) return EMPTY_ROOM_TIMEOUT;
  return state.status === "PLAYING" ? null : ASYNC_ROOM_TIMEOUT_MS;
};

export const scheduleRoomCleanup = async (gameId: string) => {
  const session = await ensureSession(gameId);
  const delay = cleanupDelayFor(session?.server.engine.getState());
  if (delay === null) {
    // 対局中の非同期対局: 誰も居なくても残す
    await repo.cancelCleanup(gameId);
    return;
  }
  console.log(`[Cleanup] Scheduling cleanup for room ${gameId} in ${Math.round(delay / 1000)}s`);
  await repo.scheduleCleanup(gameId, Date.now() + delay);
};

export const clearRoomCleanup = async (gameId: string) => {
  await repo.cancelCleanup(gameId);
};

/**
 * 期限の来た予約を取り出して掃除する。予約を取り出せるのはクラスタ内の 1 インスタンスだけ。
 * 取り出した時点でまだ誰か居れば（別インスタンスに接続している場合を含む）削除しない。
 */
export const sweepRoomCleanups = async (now = Date.now()): Promise<string[]> => {
  const due = await repo.claimDueCleanups(now);
  const deleted: string[] = [];
  for (const gameId of due) {
    try {
      if ((await countRoomSockets(gameId)) > 0) {
        console.log(`[Cleanup] Room ${gameId} is occupied again — skipped`);
        continue;
      }
      // 予約した後で非同期対局が始まっていたら消さない（ストアの最新の状態で確かめる）
      const record = await repo.loadSession(gameId);
      if (record && cleanupDelayFor(record.state) === null) {
        console.log(`[Cleanup] Room ${gameId} is an async game in progress — skipped`);
        continue;
      }
      console.log(`[Cleanup] Cleaning up room ${gameId}`);
      await destroySession(gameId);
      getIoInstance().to(gameId).emit("error-message", "Room has been deleted due to inactivity.");
      deleted.push(gameId);
    } catch (err) {
      console.error(`[Cleanup] Failed to clean up room ${gameId}:`, err);
    }
  }
  return deleted;
};

/** 定期掃除を開始する。戻り値で停止できる */
export const startCleanupSweeper = (intervalMs = CLEANUP_SWEEP_INTERVAL) => {
  const timer = setInterval(() => {
    sweepRoomCleanups().catch((err) => console.error("[Cleanup] Sweep failed:", err));
  }, intervalMs);
  // 掃除のためにプロセスを生かし続ける必要はない
  timer.unref?.();
  return () => clearInterval(timer);
};

export const updatePresence = async (gameId: string) => {
  const io = getIoInstance();
  const roomSockets = await io.in(gameId).fetchSockets();
  const count = roomSockets.length;
  const socketIds = roomSockets.map((s) => s.id);
  const displayNames: Record<string, string> = {};
  for (const s of roomSockets) {
    const data = (s as { data?: { userId?: unknown; displayName?: unknown } }).data;
    const uid = data?.userId;
    const dname = data?.displayName;
    if (typeof uid === "string" && typeof dname === "string" && dname.length > 0) {
      displayNames[uid] = dname;
    }
  }

  // ルーム内の全員に現在の人数などを送信
  io.to(gameId).emit("metadata-update", {
    playerCount: Math.min(count, 2), // 例えば2人までをプレイヤーとする
    spectatorCount: Math.max(0, count - 2),
    activePlayers: socketIds,
    displayNames,
  });

  // gRPCストリームへの通知
  streamManager.broadcast(gameId, {
    stateUpdate: {
      metadata: {
        playerCount: Math.min(count, 2),
        activePlayers: socketIds,
      },
    },
  });

  if (count === 0) {
    await scheduleRoomCleanup(gameId);
  } else {
    await clearRoomCleanup(gameId);
  }
};
