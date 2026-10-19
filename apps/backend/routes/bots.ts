// apps/backend/routes/bots.ts
//
// 登録済みボットの管理 API（すべて要ログイン）。判定は bots/service.ts。
//   GET    /bots?gameType=      閲覧者が部屋作成時に選べるボット（公開 + 自分のもの。online 付き）
//   GET    /bots/mine           自分のボット
//   GET    /bots/game-types     ボットが指せる（テンソルアダプタのある）ゲームタイプ
//   POST   /bots                登録 → 201 { bot, token }（token はこのとき 1 回だけ返す）
//   PATCH  /bots/:id            name / gameTypes / visibility の更新
//   POST   /bots/:id/token      トークン再発行 → { token }
//   DELETE /bots/:id
// エラーは { error, code }（code は BotErrorCode）
import { Router, type Request, type Response } from "express";
import { authedUserId, requireAuth, requireRegistered } from "@engine/backend/auth/middleware";
import {
  BotError,
  botPlayableGameTypes,
  deleteBot,
  listBotsFor,
  listMyBots,
  registerBot,
  rotateBotToken,
  updateBot,
} from "@engine/backend/bots/service";
import { recordAudit } from "@engine/backend/audit/auditStore";
import type { AuditAction } from "@engine/backend/audit/types";

const router = Router();
router.use(requireAuth);

const body = (req: Request): Record<string, unknown> => {
  const b: unknown = req.body;
  return typeof b === "object" && b !== null ? (b as Record<string, unknown>) : {};
};

const handle = async (res: Response, run: () => Promise<unknown>, successStatus = 200) => {
  try {
    res.status(successStatus).json(await run());
  } catch (err) {
    if (err instanceof BotError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    console.error("[/bots] Error:", err);
    res.status(500).json({ error: "Bot operation failed", code: "INTERNAL" });
  }
};

router.get("/", async (req, res) => {
  const gameType = typeof req.query.gameType === "string" ? req.query.gameType : undefined;
  await handle(res, async () => ({ bots: await listBotsFor(authedUserId(res), gameType) }));
});

router.get("/game-types", (_req, res) => {
  res.json({ gameTypes: botPlayableGameTypes() });
});

router.get("/mine", async (_req, res) => {
  await handle(res, async () => ({ bots: await listMyBots(authedUserId(res)) }));
});

router.post("/", requireRegistered, async (req, res) => {
  const { name, gameTypes, visibility } = body(req);
  await handle(
    res,
    async () => {
      const created = await registerBot(authedUserId(res), { name, gameTypes, visibility });
      audit(req, res, "bot.create", created.bot.id, {
        name: created.bot.name,
        visibility: created.bot.visibility,
      });
      return created;
    },
    201,
  );
});

/** 成功した操作を監査ログに残す（トークンは残さない） */
const audit = (
  req: Request,
  res: Response,
  action: AuditAction,
  botId: string,
  detail?: Record<string, string>,
) =>
  void recordAudit(req, {
    actor: authedUserId(res),
    action,
    outcome: "success",
    target: { type: "bot", id: botId },
    ...(detail ? { detail } : {}),
  });

const paramId = (req: Request): string =>
  Array.isArray(req.params.id) ? req.params.id[0]! : (req.params.id as string);

router.patch("/:id", requireRegistered, async (req, res) => {
  const { name, gameTypes, visibility } = body(req);
  await handle(res, async () => {
    const bot = await updateBot(authedUserId(res), paramId(req), { name, gameTypes, visibility });
    audit(req, res, "bot.update", bot.id, { name: bot.name, visibility: bot.visibility });
    return bot;
  });
});

router.post("/:id/token", requireRegistered, async (req, res) => {
  await handle(res, async () => {
    const token = await rotateBotToken(authedUserId(res), paramId(req));
    audit(req, res, "bot.token_rotated", paramId(req));
    return { token };
  });
});

router.delete("/:id", requireRegistered, async (req, res) => {
  await handle(res, async () => {
    await deleteBot(authedUserId(res), paramId(req));
    audit(req, res, "bot.delete", paramId(req));
    return { success: true };
  });
});

export default router;
