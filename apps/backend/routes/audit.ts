// apps/backend/routes/audit.ts
//
// 監査ログの閲覧（audit/）。管理者のみ。書き換え・削除の口は無い。
//   GET /audit?action=&actor=&outcome=&before=&limit=   新しい順。続きは before に最後の at を入れて読む
//     → { events: AuditEvent[], next: string | null }（next は続きがあるときの before）
import { Router } from "express";
import { requireAdmin, requireAuth } from "@engine/backend/auth/middleware";
import { auditRepo } from "@engine/backend/audit/auditStore";
import { AUDIT_ACTIONS, isAuditAction, type AuditQuery } from "@engine/backend/audit/types";

const router = Router();
router.use(requireAuth, requireAdmin);

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const queryString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

router.get("/", async (req, res) => {
  const action = queryString(req.query.action);
  const outcome = queryString(req.query.outcome);
  const actor = queryString(req.query.actor);
  const before = queryString(req.query.before);
  const limitRaw = queryString(req.query.limit);
  const limit = limitRaw === undefined ? DEFAULT_LIMIT : Number(limitRaw);

  if (action !== undefined && !isAuditAction(action)) {
    res.status(400).json({ error: `Unknown action: ${action}`, code: "INVALID_ACTION" });
    return;
  }
  if (outcome !== undefined && outcome !== "success" && outcome !== "failure") {
    res.status(400).json({ error: "outcome must be success or failure", code: "INVALID_OUTCOME" });
    return;
  }
  if (before !== undefined && Number.isNaN(Date.parse(before))) {
    res.status(400).json({ error: "before must be an ISO 8601 time", code: "INVALID_BEFORE" });
    return;
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    res.status(400).json({ error: `limit must be 1..${MAX_LIMIT}`, code: "INVALID_LIMIT" });
    return;
  }
  if (actor !== undefined && actor.length > 64) {
    res.status(400).json({ error: "actor is too long", code: "INVALID_ACTOR" });
    return;
  }

  const query: AuditQuery = {
    limit: limit + 1,
    ...(action ? { action } : {}),
    ...(outcome ? { outcome } : {}),
    ...(actor ? { actor } : {}),
    ...(before ? { before: new Date(before).toISOString() } : {}),
  };
  try {
    const found = await auditRepo.list(query);
    const events = found.slice(0, limit);
    const next = found.length > limit ? (events.at(-1)?.at ?? null) : null;
    res.json({ events, next, actions: AUDIT_ACTIONS });
  } catch (err) {
    console.error("[/audit] failed:", err);
    res.status(500).json({ error: "Failed to read the audit log", code: "INTERNAL" });
  }
});

export default router;
