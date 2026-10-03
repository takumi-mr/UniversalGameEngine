// apps/backend/auth/admin.ts
//
// 管理者の判定と任命・解除。管理者は 2 種類:
//   - 環境変数 ADMIN_USERS のユーザー（初期の管理者）。常に管理者で、画面からは外せない
//   - 管理者が管理画面（/admin/users）で任命したユーザー。ユーザーレコードの `admin` に記録する
// 管理者かどうかは JWT に載せず毎回ストアを引くので、解除はすぐ効く（トークンの有効期限を待たない）。
import { adminUsers } from "@engine/backend/config";
import { isGuestUserId } from "@engine/backend/auth/guest";
import { userRepo } from "@engine/backend/auth/userStore";

/** 環境変数 ADMIN_USERS の管理者か（ユーザー名は大文字小文字を区別しない） */
export const isEnvAdmin = (userId: string): boolean => adminUsers().has(userId.toLowerCase());

/** 管理者か（ADMIN_USERS にいる、または管理画面で任命されている）。ゲストは管理者になれない */
export async function isAdmin(userId: string): Promise<boolean> {
  if (isGuestUserId(userId)) return false;
  if (isEnvAdmin(userId)) return true;
  const user = await userRepo.findByUsername(userId);
  return user?.admin !== undefined;
}

/** 管理画面に出す管理者 1 人 */
export interface AdminView {
  username: string;
  /** env: 環境変数 ADMIN_USERS（画面からは外せない） / granted: 管理画面で任命 */
  source: "env" | "granted";
  grantedBy: string | null;
  grantedAt: string | null;
  /** ユーザーとして登録済みか（ADMIN_USERS に未登録の名前を書いてもよい。登録すると管理者になる） */
  registered: boolean;
}

export type AdminErrorCode =
  | "USER_NOT_FOUND"
  | "GUEST_NOT_ALLOWED"
  | "ENV_ADMIN"
  | "CANNOT_REVOKE_SELF"
  | "NOT_ADMIN";

export class AdminError extends Error {
  readonly code: AdminErrorCode;
  readonly status: number;
  constructor(code: AdminErrorCode, status: number, message: string) {
    super(message);
    this.name = "AdminError";
    this.code = code;
    this.status = status;
  }
}

/** 管理者の一覧（ADMIN_USERS の管理者 → 任命の古い順） */
export async function listAdmins(): Promise<AdminView[]> {
  const envNames = [...adminUsers()];
  const envUsers = await Promise.all(envNames.map((name) => userRepo.findByUsername(name)));
  const views: AdminView[] = envNames.map((name, i) => ({
    username: envUsers[i]?.username ?? name,
    source: "env",
    grantedBy: null,
    grantedAt: null,
    registered: envUsers[i] !== null,
  }));
  for (const user of await userRepo.listAdmins()) {
    // ADMIN_USERS にも書かれている人は env として 1 回だけ出す
    if (isEnvAdmin(user.username) || !user.admin) continue;
    views.push({
      username: user.username,
      source: "granted",
      grantedBy: user.admin.grantedBy,
      grantedAt: user.admin.grantedAt,
      registered: true,
    });
  }
  return views;
}

/** 登録済みのユーザーを管理者に任命する（すでに管理者なら何もしない） */
export async function grantAdmin(username: unknown, grantedBy: string): Promise<AdminView> {
  if (typeof username !== "string" || username.trim() === "") {
    throw new AdminError("USER_NOT_FOUND", 404, "User not found");
  }
  const name = username.trim();
  if (isGuestUserId(name)) {
    throw new AdminError("GUEST_NOT_ALLOWED", 400, "Guests cannot be administrators");
  }
  const user = await userRepo.findByUsername(name);
  if (!user) throw new AdminError("USER_NOT_FOUND", 404, "User not found");
  if (isEnvAdmin(user.username)) {
    return {
      username: user.username,
      source: "env",
      grantedBy: null,
      grantedAt: null,
      registered: true,
    };
  }
  const granted =
    user.admin !== undefined
      ? user
      : await userRepo.setAdmin(user.username, { grantedBy, grantedAt: new Date().toISOString() });
  if (!granted?.admin) throw new AdminError("USER_NOT_FOUND", 404, "User not found");
  return {
    username: granted.username,
    source: "granted",
    grantedBy: granted.admin.grantedBy,
    grantedAt: granted.admin.grantedAt,
    registered: true,
  };
}

/**
 * 管理画面で任命した管理者を解除する。ADMIN_USERS の管理者は外せない（環境変数を変える）。
 * 自分自身も外せない（最後の管理者が誤って自分を外して誰も管理できなくなるのを防ぐ。他の管理者に外してもらう）
 */
export async function revokeAdmin(username: string, revokedBy: string): Promise<void> {
  if (isEnvAdmin(username)) {
    throw new AdminError(
      "ENV_ADMIN",
      409,
      "Administrators from ADMIN_USERS cannot be revoked here",
    );
  }
  if (username.toLowerCase() === revokedBy.toLowerCase()) {
    throw new AdminError("CANNOT_REVOKE_SELF", 409, "You cannot revoke yourself");
  }
  const user = await userRepo.findByUsername(username);
  if (!user) throw new AdminError("USER_NOT_FOUND", 404, "User not found");
  if (!user.admin) throw new AdminError("NOT_ADMIN", 404, "The user is not an administrator");
  await userRepo.setAdmin(user.username, null);
}
