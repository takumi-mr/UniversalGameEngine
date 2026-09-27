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
import { isAdmin } from "@engine/backend/auth/middleware";
import type { UserGameRating, UserRecord } from "@engine/backend/auth/types";

export type AuthErrorCode =
  | UsernameError
  | PasswordError
  | "USERNAME_TAKEN"
  | "INVALID_CREDENTIALS";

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

export interface UserProfile {
  userId: string;
  createdAt: string;
  /** 管理者か（拡張機能の管理画面を出すかの判断に使う。権限の判定はサーバーが API ごとに行う） */
  isAdmin: boolean;
  ratings?: Record<string, UserGameRating>;
}

/** トークンの userId（ユーザー名）から公開してよいプロフィールを返す */
export async function getProfile(userId: string): Promise<UserProfile | null> {
  const user = await userRepo.findByUsername(userId);
  return user
    ? {
        userId: user.username,
        createdAt: user.createdAt,
        isAdmin: isAdmin(user.username),
        ratings: user.ratings ? structuredClone(user.ratings) : {},
      }
    : null;
}
