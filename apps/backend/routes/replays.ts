// apps/backend/routes/replays.ts
import { Router } from "express";
import { requireAuth } from "@engine/backend/auth/middleware";
import { repo } from "@engine/backend/store/sessionStore";
import { gameRegistry } from "@engine/extension-host";
import { LEGACY_RULES_VERSION } from "@engine/sdk";
import { ensureGameType } from "@engine/backend/extensions/installedBundles";

const router = Router();

// /replays 配下はすべて認証が必要（終局後の記録も対局の全履歴なので、ログインユーザーにだけ返す）
router.use(requireAuth);

// 記録されたゲーム履歴（リプレイ）を取得する。
// 記録は対局中にも REPLAY_FLUSH_SIZE 手ごとに追記されるが、初期状態（配札・サーバーシード）と
// 全アクション（秘密の入札・選択を含む）をそのまま持つので、終局するまでは返さない。
// 終局は finalServerSeed（終局時の追記でだけ開示される）の有無で判定する
router.get("/:gameId", async (req, res) => {
  const { gameId } = req.params;

  try {
    const record = await repo.loadGameRecord(gameId);
    if (!record || record.finalServerSeed === undefined) {
      return res.status(404).json({ error: "Replay not found" });
    }

    // 記録したときの版を動かせるルールが無ければ再生できない（リプレイはクライアントがその版のルールで
    // アクションを適用し直して再現するため）。拡張機能を更新しても、古い版を残してあれば再生できる。
    // ゲームタイプを記録するようになる前の記録は判定できないので、そのまま返す
    if (record.gameType) {
      const recordedVersion = record.rulesVersion ?? LEGACY_RULES_VERSION;
      await ensureGameType(record.gameType, recordedVersion);
      const current = gameRegistry.getDefinition(record.gameType);
      if (!current) {
        return res.status(409).json({
          error: "Game is not installed",
          gameType: record.gameType,
          recordedVersion,
        });
      }
      if (!gameRegistry.resolveDefinition(record.gameType, recordedVersion)) {
        return res.status(409).json({
          error: "Incompatible rules version",
          gameType: record.gameType,
          recordedVersion,
          installedVersion: current.version,
        });
      }
    }

    res.json(record);
  } catch (err) {
    console.error(`[Replay API] Error loading record ${gameId}:`, err);
    res.status(500).json({ error: "Failed to load replay" });
  }
});

export default router;
