// apps/backend/routes/admins.ts
//
// 管理者の管理（auth/admin.ts）。すべて管理者のみ。
//   GET    /admins             管理者の一覧（ADMIN_USERS の管理者と、管理画面で任命した管理者）
//   POST   /admins             { username } 登録済みのユーザーを管理者に任命する
//   DELETE /admins/:username   任命した管理者を解除する（ADMIN_USERS の管理者・自分自身は外せない）
import { Router, type Response } from "express";
import { authedUserId, requireAdmin, requireAuth } from "@engine/backend/auth/middleware";
import { AdminError, grantAdmin, listAdmins, revokeAdmin } from "@engine/backend/auth/admin";
import { recordAudit } from "@engine/backend/audit/auditStore";

const router = Router();
router.use(requireAuth, requireAdmin);

const sendError = (res: Response, err: unknown) => {
  if (err instanceof AdminError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  console.error("[/admins] failed:", err);
  res.status(500).json({ error: "Internal error", code: "INTERNAL" });
};

router.get("/", async (_req, res) => {
  try {
    res.json({ admins: await listAdmins() });
  } catch (err) {
    sendError(res, err);
  }
});

router.post("/", async (req, res) => {
  const { username } = (req.body ?? {}) as { username?: unknown };
  try {
    const admin = await grantAdmin(username, authedUserId(res));
    void recordAudit(req, {
      actor: authedUserId(res),
      action: "admin.grant",
      outcome: "success",
      target: { type: "user", id: admin.username },
    });
    res.status(201).json({ admin });
  } catch (err) {
    sendError(res, err);
  }
});

router.delete("/:username", async (req, res) => {
  try {
    await revokeAdmin(req.params.username, authedUserId(res));
    void recordAudit(req, {
      actor: authedUserId(res),
      action: "admin.revoke",
      outcome: "success",
      target: { type: "user", id: req.params.username },
    });
    res.status(204).end();
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
