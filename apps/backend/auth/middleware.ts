// apps/backend/auth/middleware.ts
import type { RequestHandler, Response } from "express";
import { extractBearerToken, verifyUserToken } from "@engine/backend/auth/token";

/**
 * Express 用: `Authorization: Bearer <token>` を検証し、userId を `res.locals.userId` に置く。
 * ハンドラ側は `authedUserId(res)` で取り出す。
 */
export const requireAuth: RequestHandler = (req, res, next) => {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: "No token" });
    return;
  }
  const userId = verifyUserToken(token);
  if (!userId) {
    res.status(401).json({ error: "Invalid token" });
    return;
  }
  res.locals.userId = userId;
  next();
};

/** requireAuth を通ったハンドラで、認証済みユーザー ID を取り出す */
export const authedUserId = (res: Response): string => {
  const userId: unknown = res.locals.userId;
  if (typeof userId !== "string") throw new Error("authedUserId called without requireAuth");
  return userId;
};
