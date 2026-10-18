import { Router } from "express";
import { authedUserId, requireAuth } from "@engine/backend/auth/middleware";
import { ensureSession, withSession } from "@engine/backend/store/sessionStore";
import { getIoInstance, updatePresence } from "@engine/backend/socket/roomManager";

import { isRoomMember } from "@engine/backend/store/roomAccess";
const router = Router();

// /game 配下はすべて認証が必要（userId は authedUserId(res) で取り出す）
router.use(requireAuth);

// ルームから退出する
router.post("/:gameId/leave", async (req, res) => {
  const gameId = req.params.gameId.toLowerCase();
  const userId = authedUserId(res);

  // ロックの中でエンジンの組み込み LEAVE を適用し、保存してから通知する。
  // 開始前なら席が空き、対局中なら離脱した側の敗北（RESIGN / 強制終了）として扱われる
  const result = await withSession(gameId, async (session) => {
    if (
      !session.server.engine.dispatch({ type: "LEAVE", playerId: userId, timestamp: Date.now() })
    ) {
      return false;
    }
    await session.server.commit();
    return true;
  });

  if (result === null) return res.status(404).json({ error: "Game not found" });
  if (!result) return res.status(400).json({ error: "User not in game" });

  // 全員にエラー/通知として送信（フロントエンドのトースト用）
  getIoInstance().to(gameId).emit("error-message", `${userId} has left the game`);
  await updatePresence(gameId);
  return res.json({ success: true });
});

// --- HTTP Polling Endpoints ---
router.get("/:gameId/state", async (req, res) => {
  const gameId = req.params.gameId;
  const userId = authedUserId(res);

  // メモリになければストアから復元する（どのインスタンスに当たっても同じ結果になる）
  const session = await ensureSession(gameId);
  if (!session) return res.status(404).json({ error: "Game not found" });

  // ポーリングは別インスタンスの更新を見逃しやすいので、返す前にストアと同期する
  await session.server.refreshFromStore();
  // プライベートの部屋は作成者・着席しているプレイヤーだけ（PIN で入る観戦は Socket.io の join-game で）
  if (!isRoomMember(session.server.access, session.server.engine.getState(), userId)) {
    return res.status(403).json({ error: "This room is private", code: "PRIVATE_ROOM" });
  }
  res.json({ state: session.server.getPollingState(userId) });
});

router.post("/:gameId/action", async (req, res) => {
  const gameId = req.params.gameId;
  const action = req.body;
  const userId = authedUserId(res);

  const session = await ensureSession(gameId);
  if (!session) return res.status(404).json({ error: "Game not found" });

  const success = await session.server.dispatchAction(userId, action);
  if (success) {
    res.json({ success: true, state: session.server.getPollingState(userId) });
  } else {
    res.status(400).json({ error: "Invalid action or not your turn" });
  }
});

export default router;
