// apps/backend/bots/presence.ts
//
// 登録済みボットのオンライン状態と、切断後の猶予つき離席。
//
// - ServeBot ストリームが開いたら startBotPresence(botId) でオンライン印（Redis, TTL 付き）を立て、
//   ストリームを持つインスタンスが定期的に延長する。離席予約があれば取り消す。
// - ストリームが閉じたら印を消し、BOT_OFFLINE_GRACE_MS 後の離席を予約する。
// - 各インスタンスの startBotForfeitSweeper が期限の来た予約を回収し、まだオフラインなら
//   そのボットが着席しているすべての部屋で組み込み LEAVE を適用する（対局中なら敗北。開始前なら席を空ける）。
import { botRepo } from "@engine/backend/bots/botStore";
import {
  BOT_OFFLINE_GRACE_MS,
  BOT_PRESENCE_REFRESH_MS,
  BOT_PRESENCE_TTL_MS,
} from "@engine/backend/config";
import { repo, withSession } from "@engine/backend/store/sessionStore";
import { getIoInstance, updatePresence } from "@engine/backend/socket/roomManager";
import { evaluatorPresenceKey } from "@engine/backend/bots/evaluation";

export const BOT_FORFEIT_SWEEP_INTERVAL = 15 * 1000;

/** このインスタンスが ServeBot ストリームを持っているボット（同じボットが複数本張ることもある） */
const localStreams = new Map<string, number>();

/**
 * ボットをオンラインにし、印の延長を始める。戻り値の stop() でオフラインにして離席を予約する。
 */
export async function startBotPresence(botId: string): Promise<() => Promise<void>> {
  localStreams.set(botId, (localStreams.get(botId) ?? 0) + 1);
  await botRepo.clearOfflineForfeit(botId);
  await botRepo.touchOnline(botId, BOT_PRESENCE_TTL_MS);
  const timer = setInterval(() => {
    botRepo
      .touchOnline(botId, BOT_PRESENCE_TTL_MS)
      .catch((err) => console.error(`[BotPresence] Failed to refresh ${botId}:`, err));
  }, BOT_PRESENCE_REFRESH_MS);
  timer.unref?.();

  let stopped = false;
  return async () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    const remaining = (localStreams.get(botId) ?? 1) - 1;
    if (remaining > 0) {
      localStreams.set(botId, remaining);
      return; // 同じボットの別ストリームがまだこのインスタンスにある
    }
    localStreams.delete(botId);
    await botRepo.setOffline(botId);
    await botRepo.scheduleOfflineForfeit(botId, Date.now() + BOT_OFFLINE_GRACE_MS);
  };
}

/** このインスタンスにある、評価を受け付ける ServeBot ストリームの数（ボットごと） */
const localEvaluatorStreams = new Map<string, number>();

/**
 * 評価を受け付ける（ServeBotRequest.accept_evaluations）ボットのオンライン印を立て、延長を始める。
 * ボット自身の印（startBotPresence）とは別のキーで、切れても離席の予約はしない。戻り値の stop() で消す
 */
export async function startEvaluatorPresence(botId: string): Promise<() => Promise<void>> {
  const key = evaluatorPresenceKey(botId);
  localEvaluatorStreams.set(botId, (localEvaluatorStreams.get(botId) ?? 0) + 1);
  await botRepo.touchOnline(key, BOT_PRESENCE_TTL_MS);
  const timer = setInterval(() => {
    botRepo
      .touchOnline(key, BOT_PRESENCE_TTL_MS)
      .catch((err) => console.error(`[BotPresence] Failed to refresh evaluator ${botId}:`, err));
  }, BOT_PRESENCE_REFRESH_MS);
  timer.unref?.();

  let stopped = false;
  return async () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    const remaining = (localEvaluatorStreams.get(botId) ?? 1) - 1;
    if (remaining > 0) {
      localEvaluatorStreams.set(botId, remaining);
      return;
    }
    localEvaluatorStreams.delete(botId);
    await botRepo.setOffline(key);
  };
}

/** ボットが着席している部屋（gameId → そのボットの席の playerId 一覧）をストアから探す */
export async function findBotSeats(botId: string): Promise<Map<string, string[]>> {
  const seats = new Map<string, string[]>();
  for (const { gameId } of await repo.listSessions()) {
    const record = await repo.loadSession(gameId);
    const playerIds = (record?.bots ?? []).filter((b) => b.botId === botId).map((b) => b.playerId);
    if (playerIds.length > 0) seats.set(gameId, playerIds);
  }
  return seats;
}

/**
 * オフラインのボットを着席中の全部屋から離席させる（組み込み LEAVE）。
 * 対局中なら敗北として終局し、開始前なら席が空く。離席した部屋の ID を返す
 */
export async function forfeitOfflineBot(botId: string): Promise<string[]> {
  const left: string[] = [];
  for (const [gameId, playerIds] of await findBotSeats(botId)) {
    const changed = await withSession(gameId, async (session) => {
      // 終局した部屋（片付けられるまで残る。リプレイを見るため）は何も変えない
      if (session.server.engine.getState().status === "FINISHED") return false;
      let any = false;
      for (const playerId of playerIds) {
        if (session.server.engine.dispatch({ type: "LEAVE", playerId, timestamp: Date.now() })) {
          any = true;
        }
      }
      if (any) await session.server.commit();
      return any;
    });
    if (!changed) continue;
    left.push(gameId);
    try {
      getIoInstance().to(gameId).emit("error-message", "Bot went offline and left the game");
      await updatePresence(gameId);
    } catch (err) {
      console.error(`[BotPresence] Failed to notify room ${gameId}:`, err);
    }
  }
  return left;
}

/** 期限の来た離席予約を回収し、まだオフラインのボットを離席させる。処理したボット ID を返す */
export async function sweepBotForfeits(now = Date.now()): Promise<string[]> {
  const due = await botRepo.claimDueOfflineForfeits(now);
  if (due.length === 0) return [];
  const online = await botRepo.filterOnline(due);
  const processed: string[] = [];
  for (const botId of due) {
    if (online.has(botId)) continue; // 猶予内に別インスタンスへ再接続した
    try {
      const rooms = await forfeitOfflineBot(botId);
      if (rooms.length > 0) console.log(`[BotPresence] Bot ${botId} left ${rooms.length} room(s)`);
      processed.push(botId);
    } catch (err) {
      console.error(`[BotPresence] Failed to forfeit bot ${botId}:`, err);
    }
  }
  return processed;
}

/** 定期回収を開始する。戻り値で停止できる */
export const startBotForfeitSweeper = (intervalMs = BOT_FORFEIT_SWEEP_INTERVAL) => {
  const timer = setInterval(() => {
    sweepBotForfeits().catch((err) => console.error("[BotPresence] Sweep failed:", err));
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
};
