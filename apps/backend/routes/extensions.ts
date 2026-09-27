// apps/backend/routes/extensions.ts
//
// ビルド済みの拡張機能（バンドル）をフロントに配る。
//   GET /extensions          読み込めたバンドルの一覧（manifest と、ファイルの置き場所 baseUrl）
//   GET /extensions/files/…  バンドルのファイル（EXTENSIONS_DIR をそのまま配信）
// ゲームの一覧・画面のコードは秘密ではないので認証しない（ログイン画面より前にゲーム一覧を出せるように）。
import { Router, static as serveStatic } from "express";
import { EXTENSIONS_DIR } from "@engine/backend/config";
import { listInstalledBundles } from "@engine/backend/extensions/installedBundles";

const router = Router();

router.get("/", (_req, res) => {
  res.json(
    listInstalledBundles().map(({ dirName, manifest }) => ({
      baseUrl: `/extensions/files/${encodeURIComponent(dirName)}/`,
      manifest,
    })),
  );
});

// index: false でディレクトリの一覧を出さない。ドットファイルは配らない
router.use("/files", serveStatic(EXTENSIONS_DIR, { index: false, dotfiles: "deny" }));

export default router;
