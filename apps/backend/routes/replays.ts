// apps/backend/routes/replays.ts
import { Router } from "express";
import { requireAuth } from "@engine/backend/auth/middleware";
import { repo } from "@engine/backend/store/sessionStore";
import { gameRegistry } from "@engine/extension-host";
import { isRulesVersionCompatible, LEGACY_RULES_VERSION } from "@engine/sdk";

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

    // 記録したときのルールと、今インストールされているルールのメジャーが違えば再生できない
    // （リプレイはクライアントが今のルールでアクションを適用し直して再現するため）。
    // ゲームタイプを記録するようになる前の記録は判定できないので、そのまま返す
    const def = record.gameType ? gameRegistry.getDefinition(record.gameType) : undefined;
    if (record.gameType && !def) {
      return res.status(409).json({
        error: "Game is not installed",
        gameType: record.gameType,
        recordedVersion: record.rulesVersion ?? LEGACY_RULES_VERSION,
      });
    }
    if (def && !isRulesVersionCompatible(record.rulesVersion, def.version)) {
      return res.status(409).json({
        error: "Incompatible rules version",
        gameType: record.gameType,
        recordedVersion: record.rulesVersion ?? LEGACY_RULES_VERSION,
        installedVersion: def.version,
      });
    }

    res.json(record);
  } catch (err) {
    console.error(`[Replay API] Error loading record ${gameId}:`, err);
    res.status(500).json({ error: "Failed to load replay" });
  }
});

export default router;
