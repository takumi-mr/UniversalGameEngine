// apps/backend/auth/password.ts
//
// パスワードのハッシュ化と、ユーザー名 / パスワードの形式検査。
// ハッシュは Bun 組み込みの `Bun.password`（argon2id。ソルトとパラメータはハッシュ文字列に含まれる）を使う。
import { isGuestUserId } from "@engine/backend/auth/guest";

/** ユーザー名の形式: 英数字とアンダースコア、3〜20 文字 */
export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;
export const PASSWORD_MIN_LENGTH = 8;
/** argon2 に渡す長さの上限（極端に長い入力でハッシュ計算を重くさせない） */
export const PASSWORD_MAX_LENGTH = 128;

/**
 * 登録できないユーザー名。
 * - spectator: 配信先 ID `SPECTATOR`（sessionStore）と衝突する
 * - anonymous: gRPC が無認証の呼び出しに割り当てる ID
 * - bot_ で始まるもの: サーバーが着席させるボットの playerId（`bot_<idx>_<rand>`）と見分けがつかなくなる
 * - guest_ で始まるもの: ゲストの席 ID（auth/guest.ts）。接頭辞でゲストを判定する（レーティング対象外など）ので取らせない
 */
const isReservedUsername = (username: string): boolean => {
  const lower = username.toLowerCase();
  return (
    lower === "spectator" ||
    lower === "anonymous" ||
    lower.startsWith("bot_") ||
    isGuestUserId(lower)
  );
};

export type UsernameError = "USERNAME_INVALID" | "USERNAME_RESERVED";
export type PasswordError = "PASSWORD_TOO_SHORT" | "PASSWORD_TOO_LONG";

/** 形式が正しければ null、そうでなければエラーコード */
export const validateUsername = (username: unknown): UsernameError | null => {
  if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) return "USERNAME_INVALID";
  if (isReservedUsername(username)) return "USERNAME_RESERVED";
  return null;
};

export const validatePassword = (password: unknown): PasswordError | null => {
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH) {
    return "PASSWORD_TOO_SHORT";
  }
  if (password.length > PASSWORD_MAX_LENGTH) return "PASSWORD_TOO_LONG";
  return null;
};

export const hashPassword = (password: string): Promise<string> =>
  Bun.password.hash(password, { algorithm: "argon2id" });

export const verifyPassword = (password: string, hash: string): Promise<boolean> =>
  Bun.password.verify(password, hash);
