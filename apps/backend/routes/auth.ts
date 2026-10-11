// apps/backend/routes/auth.ts
//
// アカウント登録 / ログイン / 自分の情報。判定は auth/service.ts、トークンは auth/token.ts。
//   POST /auth/register { username, password } → 201 { token, userId }
//   POST /auth/login    { username, password } → 200 { token, userId }
//   GET  /auth/me       (Bearer)              → 200 { userId, createdAt }
//   POST /auth/password (Bearer) { currentPassword, newPassword } → 204
// エラーは { error: <人間向け>, code: <機械可読> }。code はフロントの i18n（auth.errors.<code>）に対応する。
import { Router, type Request, type Response } from "express";
import {
  AuthError,
  changePassword,
  getProfile,
  loginAsGuest,
  loginWithPassword,
  registerWithPassword,
  updateGuestDisplayName,
  type AuthSession,
} from "@engine/backend/auth/service";
import { authedDisplayName, authedUserId, requireAuth } from "@engine/backend/auth/middleware";
import { authLimiter } from "@engine/backend/rateLimiter";

const router = Router();

/** リクエストボディから username / password を取り出す（型の検査は service 側） */
const credentials = (req: Request): { username: unknown; password: unknown } => {
  const body: unknown = req.body;
  if (typeof body !== "object" || body === null)
    return { username: undefined, password: undefined };
  const { username, password } = body as { username?: unknown; password?: unknown };
  return { username, password };
};

/** 接続元 IP ごとのレート制限。超えていれば 429 を返して true */
const rateLimited = (req: Request, res: Response): boolean => {
  const key = req.ip ?? "unknown";
  if (authLimiter.tryAcquire(key)) return false;
  res.status(429).json({ error: "Too many attempts. Try again later.", code: "RATE_LIMITED" });
  return true;
};

const respond = async (
  res: Response,
  successStatus: number,
  run: () => Promise<AuthSession>,
): Promise<void> => {
  try {
    res.status(successStatus).json(await run());
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    console.error("[/auth] Error:", err);
    res.status(500).json({ error: "Authentication failed", code: "INTERNAL" });
  }
};

router.post("/register", async (req, res) => {
  if (rateLimited(req, res)) return;
  const { username, password } = credentials(req);
  await respond(res, 201, () => registerWithPassword(username, password));
});

router.post("/login", async (req, res) => {
  if (rateLimited(req, res)) return;
  const { username, password } = credentials(req);
  await respond(res, 200, () => loginWithPassword(username, password));
});

router.post("/guest", async (req, res) => {
  if (rateLimited(req, res)) return;
  const body: unknown = req.body;
  const displayName =
    typeof body === "object" && body !== null
      ? (body as { displayName?: unknown }).displayName
      : undefined;
  await respond(res, 201, () => loginAsGuest(displayName));
});

router.patch("/guest", requireAuth, async (req, res) => {
  const body: unknown = req.body;
  const displayName =
    typeof body === "object" && body !== null
      ? (body as { displayName?: unknown }).displayName
      : undefined;
  await respond(res, 200, () => updateGuestDisplayName(authedUserId(res), displayName));
});

router.post("/password", requireAuth, async (req, res) => {
  if (rateLimited(req, res)) return;
  const body: unknown = req.body;
  const { currentPassword, newPassword } =
    typeof body === "object" && body !== null
      ? (body as { currentPassword?: unknown; newPassword?: unknown })
      : { currentPassword: undefined, newPassword: undefined };
  try {
    await changePassword(authedUserId(res), currentPassword, newPassword);
    res.status(204).end();
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    console.error("[/auth/password] Error:", err);
    res.status(500).json({ error: "Failed to change password", code: "INTERNAL" });
  }
});

router.get("/me", requireAuth, async (_req, res) => {
  const profile = await getProfile(authedUserId(res), authedDisplayName(res));
  // トークンは有効でもアカウントが消えている場合（DB を作り直した等）は再ログインさせる
  if (!profile) {
    res.status(401).json({ error: "Account not found", code: "ACCOUNT_NOT_FOUND" });
    return;
  }
  res.json(profile);
});

export default router;
