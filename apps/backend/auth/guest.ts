// apps/backend/auth/guest.ts
//
// ゲスト（匿名）プレイヤーの ID と表示名の規則。
//
// ゲストはアカウントを作らずに遊べるプレイヤーで、ユーザーの DB には何も保存しない（ステートレス）。
//   - 席 ID（JWT の userId）はサーバーが採番する `guest_<12 桁の 16 進>`。登録ユーザーは `guest_` で始まる名前を
//     取れない（password.ts の予約）ので、接頭辞だけでゲストかを判定できる
//   - 表示名は本人が決める自由な文字列で、JWT に載せる。変更はトークンの再発行（routes/auth.ts）
//   - レーティングの対象外（rating/ratingService.ts の isAnonymous）、ボットの登録もできない（requireRegistered）
//   - トークンの期限（JWT_EXPIRES_IN）が切れたら別のゲストになる（同じ席 ID には戻れない）
import { randomUUID } from "crypto";

export const GUEST_ID_PREFIX = "guest_";

/** 表示名の長さの上限（書記素ではなくコードポイント数で数える） */
export const DISPLAY_NAME_MAX_LENGTH = 20;

/** ゲストの席 ID か（大文字小文字は区別しない。登録ユーザーはこの接頭辞を取れない） */
export const isGuestUserId = (userId: string): boolean =>
  userId.toLowerCase().startsWith(GUEST_ID_PREFIX);

/** 新しいゲストの席 ID。推測されにくく、他のゲストと衝突しない長さの乱数にする */
export const newGuestUserId = (): string =>
  GUEST_ID_PREFIX + randomUUID().replace(/-/g, "").slice(0, 12);

export type DisplayNameError = "DISPLAY_NAME_INVALID";

/**
 * 表示名を正規化する（NFC・前後の空白を落とし、連続する空白を 1 つにする）。
 * 空・長すぎる・制御文字や書式文字（ゼロ幅文字・双方向制御など、表示を偽装できるもの）を含むなら null
 */
export const normalizeDisplayName = (input: unknown): string | null => {
  if (typeof input !== "string") return null;
  const name = input.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (name.length === 0) return null;
  if ([...name].length > DISPLAY_NAME_MAX_LENGTH) return null;
  // \p{C}: 制御文字・書式文字（U+200B 等）・私用領域・未割り当て
  if (/\p{C}/u.test(name)) return null;
  return name;
};
