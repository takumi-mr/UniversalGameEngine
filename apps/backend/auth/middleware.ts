// apps/backend/auth/middleware.ts
import type { RequestHandler, Response } from "express";
import { extractBearerToken, verifyUserTokenClaims } from "@engine/backend/auth/token";
import { isGuestUserId } from "@engine/backend/auth/guest";
import { adminUsers, isRlMode } from "@engine/backend/config";

const authenticate =
  (allowAnonymousInRlMode: boolean): RequestHandler =>
  (req, res, next) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      if (allowAnonymousInRlMode && isRlMode()) {
        res.locals.userId = "anonymous";
        next();
        return;
      }
      res.status(401).json({ error: "No token" });
      return;
    }
    const claims = verifyUserTokenClaims(token);
    if (!claims) {
      res.status(401).json({ error: "Invalid token" });
      return;
    }
    res.locals.userId = claims.userId;
    res.locals.displayName = claims.displayName;
    next();
  };

/**
 * Express 用: `Authorization: Bearer <token>` を検証し、userId を `res.locals.userId` に置く。
 * ハンドラ側は `authedUserId(res)` で取り出す。
 */
export const requireAuth: RequestHandler = authenticate(false);

/**
 * `requireAuth` と同じだが、トークンなしを `RL_MODE=true` のときだけ `anonymous` として通す（gRPC と同じ規則）。
 * ローカルのボット配信（`serve.py` の部屋一覧ポーリング）がログインせずに使う読み取り専用の経路にだけ付ける。
 */
export const requireAuthOrRlAnonymous: RequestHandler = authenticate(true);

/** requireAuth を通ったハンドラで、認証済みユーザー ID を取り出す */
export const authedUserId = (res: Response): string => {
  const userId: unknown = res.locals.userId;
  if (typeof userId !== "string") throw new Error("authedUserId called without requireAuth");
  return userId;
};

/** requireAuth を通ったハンドラで、トークンに載っている表示名（ゲストのみ）を取り出す */
export const authedDisplayName = (res: Response): string | undefined => {
  const displayName: unknown = res.locals.displayName;
  return typeof displayName === "string" ? displayName : undefined;
};

/**
 * requireAuth の後に付ける: ゲスト（auth/guest.ts）なら 403。
 * アカウントに紐づけて残すもの（ボットの登録など）はゲストに作らせない（トークンが切れると持ち主がいなくなる）
 */
export const requireRegistered: RequestHandler = (_req, res, next) => {
  if (isGuestUserId(authedUserId(res))) {
    res
      .status(403)
      .json({ error: "Guests cannot do this. Please register.", code: "GUEST_NOT_ALLOWED" });
    return;
  }
  next();
};

/** 管理者か（ADMIN_USERS に名前がある。ユーザー名は大文字小文字を区別しない） */
export const isAdmin = (userId: string): boolean => adminUsers().has(userId.toLowerCase());

/** requireAuth の後に付ける: 管理者でなければ 403 */
export const requireAdmin: RequestHandler = (_req, res, next) => {
  if (!isAdmin(authedUserId(res))) {
    res.status(403).json({ error: "Administrator only", code: "FORBIDDEN" });
    return;
  }
  next();
};
