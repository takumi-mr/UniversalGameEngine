// apps/backend/store/roomAccess.ts
//
// プライベートの部屋（作成時に private を指定）の入室の判定。
// 入れるのは、部屋を作った人・着席しているプレイヤー・PIN を知っている人だけ。PIN は 6 桁の数字で、
// 部屋の記録（SessionRecord.access）にだけあり、配信する状態には入らない。
// 観戦（join-game の asSpectator）・チャット・状態の取得（GET /game/:id/state・gRPC StreamEvents）も同じ判定を通す。
// 部屋の ID は推測できない UUID だが、プライベートの部屋も一覧には出る（鍵つきで）ので、ID を知っているだけでは入れない。
import { randomInt, timingSafeEqual } from "node:crypto";
import type { BaseGameState } from "@engine/sdk";
import type { RoomAccess } from "@engine/shared/stores/repository";
import { roomPinLimiter } from "@engine/backend/rateLimiter";

export const PIN_LENGTH = 6;

/** プライベートの部屋の設定を作る（PIN は暗号論的な乱数） */
export function createRoomAccess(ownerId: string): RoomAccess {
  return { pin: String(randomInt(0, 10 ** PIN_LENGTH)).padStart(PIN_LENGTH, "0"), ownerId };
}

/** PIN 無しで入れるか: 公開の部屋、作成者、着席しているプレイヤー（ボットを含む） */
export function isRoomMember(
  access: RoomAccess | undefined,
  state: BaseGameState,
  userId: string,
): boolean {
  if (!access) return true;
  if (access.ownerId === userId) return true;
  return Object.values(state.players ?? {}).includes(userId);
}

const samePin = (expected: string, given: string): boolean => {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
};

export type RoomEntryDenial = "PIN_REQUIRED" | "PIN_INVALID" | "RATE_LIMITED";

/**
 * 部屋に入れるかを判定する。PIN を試すときは回数を数える（ユーザーごと・接続元ごと）
 * @param pin 参加者が入力した PIN（無ければ PIN 無しで入れるかだけを見る）
 * @param remoteAddress 接続元（無ければユーザーだけで数える）
 * @returns 入れれば undefined、入れなければ理由
 */
export function checkRoomEntry(
  access: RoomAccess | undefined,
  state: BaseGameState,
  userId: string,
  pin: unknown,
  remoteAddress?: string,
): RoomEntryDenial | undefined {
  if (isRoomMember(access, state, userId)) return undefined;
  if (typeof pin !== "string" || pin === "") return "PIN_REQUIRED";
  const userOk = roomPinLimiter.tryAcquire(`user:${userId}`);
  const ipOk = remoteAddress === undefined || roomPinLimiter.tryAcquire(`ip:${remoteAddress}`);
  if (!userOk || !ipOk) return "RATE_LIMITED";
  return samePin(access!.pin, pin.trim()) ? undefined : "PIN_INVALID";
}

/**
 * プライベートのリプレイを見られるか: 一度でも着席したプレイヤー（記録の初期状態の席と JOIN）
 */
export function isReplayParticipant(
  record: { initialState: BaseGameState; actions: { type: string; playerId?: string }[] },
  userId: string,
): boolean {
  if (Object.values(record.initialState.players ?? {}).includes(userId)) return true;
  return record.actions.some((a) => a.type === "JOIN" && a.playerId === userId);
}
