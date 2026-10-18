// apps/backend/routes/replays.ts
import express, { Router } from "express";
import { authedUserId, requireAuth } from "@engine/backend/auth/middleware";
import { repo } from "@engine/backend/store/sessionStore";
import { gameRegistry } from "@engine/extension-host";
import { LEGACY_RULES_VERSION, type BaseGameAction, type BaseGameState } from "@engine/sdk";
import type { GameRecord } from "@engine/sdk";
import { ensureGameType } from "@engine/backend/extensions/installedBundles";
import { ANALYZE_MAX_POSITIONS } from "@engine/backend/config";
import { analyzeLimiters } from "@engine/backend/rateLimiter";
import {
  analyzePositions,
  botEvaluator,
  builtinEvaluator,
  type AnalyzePosition,
  type PositionEvaluator,
} from "@engine/backend/replays/analyze";
import { resolveBotEvaluator } from "@engine/backend/bots/service";
import { isReplayParticipant } from "@engine/backend/store/roomAccess";

const router = Router();

// /replays 配下はすべて認証が必要（終局後の記録も対局の全履歴なので、ログインユーザーにだけ返す）
router.use(requireAuth);

type LoadResult =
  | { ok: true; record: GameRecord<BaseGameState, BaseGameAction> }
  | { ok: false; status: number; body: Record<string, unknown> };

/**
 * 終局した記録を、再生できるルールがあることを確かめて読み込む（取得と解析で共通）。
 * プライベートの部屋の記録は、その対局に着席したプレイヤーにだけ返す（他の人には無いものとして 404）
 */
async function loadFinishedRecord(gameId: string, userId: string): Promise<LoadResult> {
  const record = await repo.loadGameRecord(gameId);
  if (!record || record.finalServerSeed === undefined) {
    return { ok: false, status: 404, body: { error: "Replay not found" } };
  }
  if (record.private && !isReplayParticipant(record, userId)) {
    return { ok: false, status: 404, body: { error: "Replay not found" } };
  }

  // 記録したときの版を動かせるルールが無ければ再生できない（リプレイはクライアントがその版のルールで
  // アクションを適用し直して再現するため）。拡張機能を更新しても、古い版を残してあれば再生できる。
  // ゲームタイプを記録するようになる前の記録は判定できないので、そのまま返す
  if (record.gameType) {
    const recordedVersion = record.rulesVersion ?? LEGACY_RULES_VERSION;
    await ensureGameType(record.gameType, recordedVersion);
    const current = gameRegistry.getDefinition(record.gameType);
    if (!current) {
      return {
        ok: false,
        status: 409,
        body: { error: "Game is not installed", gameType: record.gameType, recordedVersion },
      };
    }
    if (!gameRegistry.resolveDefinition(record.gameType, recordedVersion)) {
      return {
        ok: false,
        status: 409,
        body: {
          error: "Incompatible rules version",
          gameType: record.gameType,
          recordedVersion,
          installedVersion: current.version,
        },
      };
    }
  }
  return { ok: true, record: record as GameRecord<BaseGameState, BaseGameAction> };
}

// 記録されたゲーム履歴（リプレイ）を取得する。
// 記録は対局中にも REPLAY_FLUSH_SIZE 手ごとに追記されるが、初期状態（配札・サーバーシード）と
// 全アクション（秘密の入札・選択を含む）をそのまま持つので、終局するまでは返さない。
// 終局は finalServerSeed（終局時の追記でだけ開示される）の有無で判定する
router.get("/:gameId", async (req, res) => {
  const { gameId } = req.params;

  try {
    const loaded = await loadFinishedRecord(gameId, authedUserId(res));
    if (!loaded.ok) return res.status(loaded.status).json(loaded.body);
    res.json(loaded.record);
  } catch (err) {
    console.error(`[Replay API] Error loading record ${gameId}:`, err);
    res.status(500).json({ error: "Failed to load replay" });
  }
});

const isPosition = (p: unknown): p is AnalyzePosition => {
  if (typeof p !== "object" || p === null) return false;
  const { step, branch } = p as Record<string, unknown>;
  if (!Number.isInteger(step) || (step as number) < 0) return false;
  if (branch === undefined) return true;
  return (
    Array.isArray(branch) &&
    branch.length <= 256 &&
    branch.every((a) => typeof a === "object" && a !== null && typeof a.type === "string")
  );
};

// 局面ごとの AI 評価（リプレイの解析）。
// body: { positions: [{ step, branch? }]（最大 ANALYZE_MAX_POSITIONS）, evaluator?: "builtin" | "bot:<id>" }。
// 局面はサーバーが記録から組み立てる。取得と同じく終局した記録だけ。
// evaluator が登録済みボットなら、部屋の席に選べるボットと同じ条件（公開か自分のもの・対応ゲーム）で、
// 評価を受け付けて待ち受けていること
router.post("/:gameId/analyze", express.json({ limit: "256kb" }), async (req, res) => {
  const { gameId } = req.params;
  const positions: unknown = req.body?.positions;
  const evaluatorSpec: unknown = req.body?.evaluator ?? "builtin";
  if (
    typeof evaluatorSpec !== "string" ||
    (evaluatorSpec !== "builtin" && !/^bot:[\w-]{1,64}$/.test(evaluatorSpec))
  ) {
    return res.status(400).json({ error: "Invalid evaluator", code: "INVALID_EVALUATOR" });
  }
  if (
    !Array.isArray(positions) ||
    positions.length === 0 ||
    positions.length > ANALYZE_MAX_POSITIONS ||
    !positions.every(isPosition)
  ) {
    return res.status(400).json({ error: "Invalid positions" });
  }

  try {
    const loaded = await loadFinishedRecord(gameId, authedUserId(res));
    if (!loaded.ok) return res.status(loaded.status).json(loaded.body);
    if (!loaded.record.gameType) {
      return res.status(409).json({ error: "Record has no game type" });
    }
    let evaluator: PositionEvaluator = builtinEvaluator();
    if (evaluatorSpec.startsWith("bot:")) {
      const resolved = await resolveBotEvaluator(
        evaluatorSpec.slice("bot:".length),
        authedUserId(res),
        loaded.record.gameType,
      );
      if ("error" in resolved) {
        return res.status(409).json({ error: "Evaluator is not available", code: resolved.error });
      }
      evaluator = botEvaluator(resolved.bot.id);
    }
    // 局面の数で数える（評価器の種類ごとの枠）
    const limiter = evaluatorSpec === "builtin" ? analyzeLimiters.builtin : analyzeLimiters.bot;
    if (!limiter.tryAcquireMany(authedUserId(res), positions.length)) {
      evaluator.close();
      return res.status(429).json({ error: "RATE_LIMITED", code: "RATE_LIMITED" });
    }
    const results = await analyzePositions(loaded.record, positions, evaluator);
    if (!results) return res.status(409).json({ error: "Game is not installed" });
    res.json({ results });
  } catch (err) {
    console.error(`[Replay API] Error analyzing ${gameId}:`, err);
    res.status(500).json({ error: "Failed to analyze replay" });
  }
});

export default router;
