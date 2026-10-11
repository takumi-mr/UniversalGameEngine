// apps/backend/auth/service.ts
//
// アカウント登録とログインのユースケース。ルート（routes/auth.ts）は入出力の変換だけを行い、判定はここに置く。
// OAuth を足すときは、プロバイダの検証後に `userRepo.findByIdentity` → なければ登録 → `issueSession` の順で
// 同じ AuthSession を返す関数をここに追加する。
import { userRepo } from "@engine/backend/auth/userStore";
import {
  hashPassword,
  validatePassword,
  validateUsername,
  verifyPassword,
  type PasswordError,
  type UsernameError,
} from "@engine/backend/auth/password";
import { signUserToken } from "@engine/backend/auth/token";
import { isAdmin } from "@engine/backend/auth/admin";
import {
  isGuestUserId,
  newGuestUserId,
  normalizeDisplayName,
  type DisplayNameError,
} from "@engine/backend/auth/guest";
import type { UserGameRating, UserRecord } from "@engine/backend/auth/types";

export type AuthErrorCode =
  | UsernameError
  | PasswordError
  | DisplayNameError
  | "USERNAME_TAKEN"
  | "INVALID_CREDENTIALS"
  | "FORBIDDEN";

/** クライアントに返す HTTP ステータスと機械可読なコード */
export class AuthError extends Error {
  readonly code: AuthErrorCode;
  readonly status: number;
  constructor(code: AuthErrorCode, status: number, message: string) {
    super(message);
    this.name = "AuthError";
    this.code = code;
    this.status = status;
  }
}

/** ログイン成功時にクライアントへ返すもの */
export interface AuthSession {
  token: string;
  userId: string;
  displayName?: string;
}

/** 認証手段を問わず、ユーザーに対してトークンを発行する */
export const issueSession = (user: UserRecord): AuthSession => ({
  token: signUserToken(user.username),
  userId: user.username,
});

const USERNAME_MESSAGES: Record<UsernameError, string> = {
  USERNAME_INVALID: "Username must be 3-20 characters of letters, digits or underscores",
  USERNAME_RESERVED: "That username is reserved",
};
const PASSWORD_MESSAGES: Record<PasswordError, string> = {
  PASSWORD_TOO_SHORT: "Password must be at least 8 characters",
  PASSWORD_TOO_LONG: "Password is too long",
};

export async function registerWithPassword(
  username: unknown,
  password: unknown,
): Promise<AuthSession> {
  const usernameError = validateUsername(username);
  if (usernameError) throw new AuthError(usernameError, 400, USERNAME_MESSAGES[usernameError]);
  const passwordError = validatePassword(password);
  if (passwordError) throw new AuthError(passwordError, 400, PASSWORD_MESSAGES[passwordError]);
  // validate* で string に絞れているが、型としては unknown のままなので明示する
  const name = username as string;
  const pass = password as string;

  const user = await userRepo.createUser({
    username: name,
    passwordHash: await hashPassword(pass),
  });
  if (!user) throw new AuthError("USERNAME_TAKEN", 409, "Username is already taken");
  return issueSession(user);
}

export async function loginWithPassword(
  username: unknown,
  password: unknown,
): Promise<AuthSession> {
  const invalid = () => new AuthError("INVALID_CREDENTIALS", 401, "Invalid username or password");
  if (typeof username !== "string" || typeof password !== "string") throw invalid();
  if (username.length === 0 || password.length === 0) throw invalid();

  const user = await userRepo.findByUsername(username);
  // ユーザーの有無で応答を変えない（存在の探索に使われないように）。
  // パスワードを持たないユーザー（OAuth のみ）もここで弾く
  if (!user || !user.passwordHash) throw invalid();
  if (!(await verifyPassword(password, user.passwordHash))) throw invalid();
  return issueSession(user);
}

/**
 * パスワードを変える（設定画面）。今のパスワードを確かめてから差し替える。
 * JWT は署名だけで検証するので、変更前に発行したトークンは期限（JWT_EXPIRES_IN）まで有効なまま
 */
export async function changePassword(
  userId: string,
  currentPassword: unknown,
  newPassword: unknown,
): Promise<void> {
  if (isGuestUserId(userId)) {
    throw new AuthError("FORBIDDEN", 403, "Guest accounts have no password");
  }
  const invalid = () => new AuthError("INVALID_CREDENTIALS", 401, "Current password is incorrect");
  if (typeof currentPassword !== "string" || currentPassword.length === 0) throw invalid();
  const passwordError = validatePassword(newPassword);
  if (passwordError) throw new AuthError(passwordError, 400, PASSWORD_MESSAGES[passwordError]);

  const user = await userRepo.findByUsername(userId);
  if (!user || !user.passwordHash) throw invalid();
  if (!(await verifyPassword(currentPassword, user.passwordHash))) throw invalid();
  await userRepo.setPasswordHash(user.username, await hashPassword(newPassword as string));
}

/** ゲスト（匿名）アカウントとしてログインし、トークンを発行する */
export async function loginAsGuest(rawDisplayName?: unknown): Promise<AuthSession> {
  let name = "Guest";
  if (rawDisplayName !== undefined && rawDisplayName !== null && rawDisplayName !== "") {
    const normalized = normalizeDisplayName(rawDisplayName);
    if (!normalized) {
      throw new AuthError(
        "DISPLAY_NAME_INVALID",
        400,
        "Display name must be 1-20 characters without control characters",
      );
    }
    name = normalized;
  }
  const guestId = newGuestUserId();
  const token = signUserToken(guestId, { displayName: name });
  return {
    token,
    userId: guestId,
    displayName: name,
  };
}

/** ゲストの表示名を変更し、新しいトークンを返す */
export async function updateGuestDisplayName(
  userId: string,
  rawDisplayName: unknown,
): Promise<AuthSession> {
  if (!isGuestUserId(userId)) {
    throw new AuthError("FORBIDDEN", 403, "Only guest accounts can change display name this way");
  }
  const normalized = normalizeDisplayName(rawDisplayName);
  if (!normalized) {
    throw new AuthError(
      "DISPLAY_NAME_INVALID",
      400,
      "Display name must be 1-20 characters without control characters",
    );
  }
  const token = signUserToken(userId, { displayName: normalized });
  return {
    token,
    userId,
    displayName: normalized,
  };
}

export interface UserProfile {
  userId: string;
  displayName?: string;
  createdAt: string;
  /** 管理者か（拡張機能の管理画面を出すかの判断に使う。権限の判定はサーバーが API ごとに行う） */
  isAdmin: boolean;
  isGuest?: boolean;
  ratings?: Record<string, UserGameRating>;
}

/** トークンの userId（ユーザー名）から公開してよいプロフィールを返す */
export async function getProfile(
  userId: string,
  displayName?: string,
): Promise<UserProfile | null> {
  if (isGuestUserId(userId)) {
    return {
      userId,
      displayName,
      createdAt: new Date().toISOString(),
      isAdmin: false,
      isGuest: true,
      ratings: {},
    };
  }
  const user = await userRepo.findByUsername(userId);
  return user
    ? {
        userId: user.username,
        createdAt: user.createdAt,
        isAdmin: await isAdmin(user.username),
        ratings: user.ratings ? structuredClone(user.ratings) : {},
      }
    : null;
}
