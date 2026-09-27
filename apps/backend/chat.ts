// apps/backend/chat.ts
//
// チャットの配信。Socket.io の send-chat と gRPC の SendChat が同じ判定・同じ配信範囲になるようにここに集約する。
import type { Server } from "socket.io";
import type { GameSession } from "@engine/backend/store/sessionStore";
import { streamManager } from "@engine/backend/network/StreamManager";

export interface ChatPayload {
  userId: string;
  displayName?: string;
  message: string;
  channel: "public" | "private";
  /** private で特定の個人に送るときの宛先。未指定 / "all" ならプレイヤー全員 */
  recipientId?: string;
  timestamp: string;
}

export interface ChatInput {
  userId: string;
  displayName?: string;
  message: unknown;
  channel?: unknown;
  recipientId?: unknown;
}

/** 着席中のプレイヤー ID */
const seatedPlayers = (session: GameSession): string[] => {
  const state = session.server.engine.getState();
  return state.players ? (Object.values(state.players).filter(Boolean) as string[]) : [];
};

/**
 * チャットを配信する。
 * - public: 部屋の全員（Socket.io ルーム + gRPC ストリーム）
 * - private: 送信者がプレイヤーのときだけ送れる。recipientId 指定なら送信者と宛先だけ、
 *   未指定ならプレイヤー全員（`${gameId}:players` ルーム / プレイヤーの gRPC ストリーム）
 * @returns 配信したら true。メッセージが不正・送信者がプレイヤーでない private なら false
 */
export async function deliverChat(
  io: Server,
  gameId: string,
  session: GameSession,
  input: ChatInput,
): Promise<boolean> {
  const { userId, displayName, message } = input;
  if (!message || typeof message !== "string") return false;
  const channel: ChatPayload["channel"] = input.channel === "private" ? "private" : "public";
  const recipientId =
    typeof input.recipientId === "string" && input.recipientId !== "all" && input.recipientId !== ""
      ? input.recipientId
      : undefined;

  const chatPayload: ChatPayload = {
    userId,
    ...(displayName ? { displayName } : {}),
    message,
    channel,
    recipientId,
    timestamp: new Date().toISOString(),
  };

  if (channel === "private") {
    const players = seatedPlayers(session);
    if (!players.includes(userId)) {
      console.warn(
        `[Chat] User ${userId} attempted to send private chat but is not a player in ${gameId}`,
      );
      return false;
    }

    if (recipientId) {
      // 特定の個人への送信: 送信者と受信者にのみ送信する
      // （fetchSockets はアダプタ越しに他インスタンスのソケットも返す）
      const targetSockets = await io.in(gameId).fetchSockets();
      for (const s of targetSockets) {
        if (s.data.userId === recipientId || s.data.userId === userId) {
          s.emit("chat-message", chatPayload);
        }
      }
      streamManager.broadcast(
        gameId,
        { chatMessage: chatPayload },
        (viewerId) => viewerId === recipientId || viewerId === userId,
      );
    } else {
      // プレイヤー全員に送信
      io.to(`${gameId}:players`).emit("chat-message", chatPayload);
      streamManager.broadcast(gameId, { chatMessage: chatPayload }, (viewerId) =>
        players.includes(viewerId),
      );
    }
  } else {
    // 全体に送信
    io.to(gameId).emit("chat-message", chatPayload);
    streamManager.broadcast(gameId, { chatMessage: chatPayload });
  }

  console.log(
    `[Chat] ${userId} sent ${channel} message to ${gameId} (recipient: ${recipientId ?? "all"})`,
  );
  return true;
}
