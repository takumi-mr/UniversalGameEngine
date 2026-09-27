// apps/backend/routes/extensions.ts
//
// ビルド済みの拡張機能（バンドル）の配信と管理。
//   GET   /extensions                 読み込んだバンドルの一覧（manifest・ファイルの置き場所 baseUrl・active）。認証なし。
//                                     active はゲーム一覧に出す現行の版（有効な拡張機能の現行の版）。それ以外は作成済みの部屋・リプレイの画面用
//   GET   /extensions/files/<dir>/…   バンドルのファイル（manifest に載っているものだけ）。認証なし
//   GET   /extensions/admin           読み込んだ全バンドル（無効なもの・手で置いたものを含む）。管理者のみ
//   POST  /extensions/admin           .ugex（application/octet-stream）をインストールする。管理者のみ
//   PATCH /extensions/admin           { id, enabled?, activeVersion? } で有効・無効、現行の版を切り替える。管理者のみ
// ゲームの一覧・画面のコードは秘密ではないので配信は認証しない（ログイン画面より前にゲーム一覧を出せるように）。
// 無効にしたバンドルのファイルも配る（既存の部屋のクライアントが画面を読み込めるように）。
import { raw, Router, type Response } from "express";
import { join } from "node:path";
import { authedUserId, requireAdmin, requireAuth } from "@engine/backend/auth/middleware";
import { EXTENSION_MAX_BYTES } from "@engine/backend/config";
import { ExtensionInstallError } from "@engine/backend/extensions/archive";
import {
  getInstalledBundle,
  installExtension,
  listInstalledBundles,
  loadInstalledBundles,
  activateVersion,
  setExtensionEnabled,
  type InstalledBundle,
} from "@engine/backend/extensions/installedBundles";

const router = Router();

const baseUrl = (bundle: InstalledBundle) =>
  `/extensions/files/${encodeURIComponent(bundle.dirName)}/`;

/** 管理画面に出す 1 件 */
const adminView = (bundle: InstalledBundle) => ({
  id: bundle.manifest.id,
  version: bundle.manifest.version,
  source: bundle.source,
  enabled: bundle.enabled,
  active: bundle.active,
  games: bundle.manifest.games,
  sdk: bundle.manifest.sdk,
  installedBy: bundle.stored?.installedBy ?? null,
  installedAt: bundle.stored?.installedAt ?? null,
  baseUrl: baseUrl(bundle),
});

router.get("/", (_req, res) => {
  res.json(
    listInstalledBundles().map((bundle) => ({
      baseUrl: baseUrl(bundle),
      manifest: bundle.manifest,
      active: bundle.enabled && bundle.active,
    })),
  );
});

router.get("/files/:dirName/*path", (req, res) => {
  const bundle = getInstalledBundle(req.params.dirName);
  const segments = req.params.path;
  const path = Array.isArray(segments) ? segments.join("/") : String(segments);
  if (!bundle || (path !== "manifest.json" && !(path in bundle.manifest.files))) {
    res.status(404).end();
    return;
  }
  // 内容はハッシュで固定されているが、エントリのファイル名は固定なので毎回確かめさせる（ETag）
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(join(bundle.root, path), { dotfiles: "deny" });
});

// --- 管理者 ---
router.use("/admin", requireAuth, requireAdmin);

const sendInstallError = (res: Response, err: unknown) => {
  if (err instanceof ExtensionInstallError) {
    res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
    return;
  }
  console.error("[/extensions] install failed:", err);
  res.status(500).json({ error: "Installation failed", code: "INTERNAL" });
};

router.get("/admin", async (_req, res) => {
  await loadInstalledBundles();
  res.json(listInstalledBundles().map(adminView));
});

router.post("/admin", raw({ type: () => true, limit: EXTENSION_MAX_BYTES }), async (req, res) => {
  const body: unknown = req.body;
  if (!(body instanceof Uint8Array) || body.byteLength === 0) {
    res.status(400).json({ error: "Send the .ugex file as the request body", code: "NO_FILE" });
    return;
  }
  try {
    const { bundle, reports } = await installExtension(
      new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
      authedUserId(res),
    );
    res.status(201).json({ extension: adminView(bundle), reports });
  } catch (err) {
    sendInstallError(res, err);
  }
});

router.patch("/admin", async (req, res) => {
  const { id, enabled, activeVersion } = (req.body ?? {}) as {
    id?: unknown;
    enabled?: unknown;
    activeVersion?: unknown;
  };
  const valid =
    typeof id === "string" &&
    (enabled === undefined || typeof enabled === "boolean") &&
    (activeVersion === undefined || typeof activeVersion === "string") &&
    (enabled !== undefined || activeVersion !== undefined);
  if (!valid) {
    res.status(400).json({
      error: "id (string) and enabled (boolean) or activeVersion (string) are required",
    });
    return;
  }
  let bundle: InstalledBundle | null = null;
  if (typeof activeVersion === "string") bundle = await activateVersion(id, activeVersion);
  if (typeof enabled === "boolean" && (activeVersion === undefined || bundle)) {
    bundle = await setExtensionEnabled(id, enabled);
  }
  if (!bundle) {
    res.status(404).json({ error: "Not installed from the admin page", code: "NOT_FOUND" });
    return;
  }
  res.json(adminView(bundle));
});

// raw() の上限を超えたとき（413）などを JSON で返す
router.use(
  "/admin",
  (err: unknown, _req: unknown, res: Response, next: (err?: unknown) => void) => {
    const status = (err as { status?: number })?.status;
    if (status === 413) {
      res
        .status(413)
        .json({ error: `The file exceeds ${EXTENSION_MAX_BYTES} bytes`, code: "TOO_LARGE" });
      return;
    }
    next(err);
  },
);

export default router;
