// apps/backend/routes/extensions.ts
//
// ビルド済みの拡張機能（バンドル）の配信と管理。
//   GET   /extensions                 読み込んだバンドルの一覧（manifest・ファイルの置き場所 baseUrl・active）。認証なし。
//                                     active はゲーム一覧に出す現行の版（有効な拡張機能の現行の版）。それ以外は作成済みの部屋・リプレイの画面用
//   GET   /extensions/files/<dir>/…   バンドルのファイル（manifest に載っているものだけ）。認証なし
//   GET   /extensions/admin           全バンドル（無効なもの・手で置いたもの・読み込まなかったもの（署名が信頼できない・
//                                     止めた版）を含む。読み込まなかったものは state: "rejected" と理由）。管理者のみ
//   POST  /extensions/admin           .ugex（application/octet-stream）をインストールする（同じ版に署名を付けるのもこれ）。管理者のみ
//   PATCH /extensions/admin           { id, enabled?, activeVersion? } で有効・無効、現行の版を切り替える。
//                                     { id, version, revoked, reason? } でその版を止める・止めるのをやめる。管理者のみ
//   GET    /extensions/admin/repositories        登録したリポジトリ（ストア）の一覧（トークンは返さない）。管理者のみ
//   POST   /extensions/admin/repositories        { url, name?, token? } でリポジトリを足す（カタログが読めることを確かめる）
//   DELETE /extensions/admin/repositories?url=…  管理画面で足したリポジトリを外す（入れた拡張機能はそのまま）
//   GET    /extensions/admin/catalog[?refresh=1] 全リポジトリのカタログをまとめたストアの一覧（インストール済みかどうかつき）
//   POST   /extensions/admin/catalog/install     { repository, id, version? } でリポジトリの .ugex を取ってきてインストールする
//                                                （アップロードと同じ検査・署名の確認・適合性テスト。extensions/repositories.ts）
// ゲームの一覧・画面のコードは秘密ではないので配信は認証しない（ログイン画面より前にゲーム一覧を出せるように）。
// 無効にしたバンドルのファイルも配る（既存の部屋のクライアントが画面を読み込めるように）。
import { raw, Router, type Request, type Response } from "express";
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
  listRejectedBundles,
  setExtensionEnabled,
  setVersionRevoked,
  type InstalledBundle,
  type RejectedBundle,
} from "@engine/backend/extensions/installedBundles";
import {
  addRepositorySource,
  getCatalog,
  installFromRepository,
  listRepositorySources,
  removeRepositorySource,
} from "@engine/backend/extensions/repositories";
import { recordAudit } from "@engine/backend/audit/auditStore";
import type { AuditEvent } from "@engine/backend/audit/types";

const router = Router();

/** 管理者の操作を監査ログに残す */
const audit = (
  req: Request,
  res: Response,
  event: Pick<AuditEvent, "action" | "outcome" | "target" | "detail">,
) => void recordAudit(req, { actor: authedUserId(res), ...event });

/** リポジトリの URL は問い合わせ部分を落として残す（URL にトークンを入れる運用でも残らないように） */
const repositoryTarget = (url: string) => {
  try {
    const parsed = new URL(url);
    return { type: "repository", id: `${parsed.origin}${parsed.pathname}` };
  } catch {
    return { type: "repository", id: "invalid" };
  }
};

/** インストールの結果（新しい版 / 既存の版への署名の追加 / 失敗）を残す */
const auditInstall = (
  req: Request,
  res: Response,
  result: { bundle: InstalledBundle; signatureAdded?: boolean } | { error: unknown },
  from: Record<string, string>,
) => {
  if ("error" in result) {
    const code = result.error instanceof ExtensionInstallError ? result.error.code : "INTERNAL";
    audit(req, res, {
      action: "extension.install_failed",
      outcome: "failure",
      detail: { ...from, code },
    });
    return;
  }
  const { bundle, signatureAdded } = result;
  audit(req, res, {
    action: signatureAdded ? "extension.signature_added" : "extension.install",
    outcome: "success",
    target: { type: "extension", id: bundle.manifest.id },
    detail: {
      ...from,
      version: bundle.manifest.version,
      signature: bundle.trust.status,
      ...(bundle.trust.status === "trusted" ? { keyId: bundle.trust.keyId } : {}),
    },
  });
};

const baseUrl = (bundle: InstalledBundle) =>
  `/extensions/files/${encodeURIComponent(bundle.dirName)}/`;

/** 管理画面に出す 1 件（読み込んだ版） */
const adminView = (bundle: InstalledBundle) => ({
  id: bundle.manifest.id,
  version: bundle.manifest.version,
  source: bundle.source,
  state: "loaded" as const,
  enabled: bundle.enabled,
  active: bundle.active,
  games: bundle.manifest.games,
  sdk: bundle.manifest.sdk,
  signature: bundle.trust,
  installedBy: bundle.stored?.installedBy ?? null,
  installedAt: bundle.stored?.installedAt ?? null,
  baseUrl: baseUrl(bundle),
});

/** 管理画面に出す 1 件（読み込まなかった版。manifest が読めなければディレクトリ名を出す） */
const rejectedView = (bundle: RejectedBundle) => ({
  id: bundle.manifest?.id ?? bundle.dirName,
  version: bundle.manifest?.version ?? "",
  source: bundle.source,
  state: "rejected" as const,
  enabled: false,
  active: false,
  games: bundle.manifest?.games ?? [],
  sdk: bundle.manifest?.sdk ?? "",
  rejection: {
    code: bundle.code,
    message: bundle.message,
    keyId: bundle.keyId ?? null,
    revoked: bundle.revoked ?? null,
  },
  installedBy: bundle.stored?.installedBy ?? null,
  installedAt: bundle.stored?.installedAt ?? null,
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
  res.json([...listInstalledBundles().map(adminView), ...listRejectedBundles().map(rejectedView)]);
});

router.post("/admin", raw({ type: () => true, limit: EXTENSION_MAX_BYTES }), async (req, res) => {
  const body: unknown = req.body;
  if (!(body instanceof Uint8Array) || body.byteLength === 0) {
    res.status(400).json({ error: "Send the .ugex file as the request body", code: "NO_FILE" });
    return;
  }
  try {
    const { bundle, reports, signatureAdded } = await installExtension(
      new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
      authedUserId(res),
    );
    auditInstall(req, res, { bundle, signatureAdded }, { source: "upload" });
    res
      .status(signatureAdded ? 200 : 201)
      .json({ extension: adminView(bundle), reports, signatureAdded: signatureAdded ?? false });
  } catch (err) {
    auditInstall(req, res, { error: err }, { source: "upload" });
    sendInstallError(res, err);
  }
});

router.patch("/admin", async (req, res) => {
  const { id, enabled, activeVersion, version, revoked, reason } = (req.body ?? {}) as {
    id?: unknown;
    enabled?: unknown;
    activeVersion?: unknown;
    version?: unknown;
    revoked?: unknown;
    reason?: unknown;
  };
  // 版を止める・止めるのをやめる
  if (revoked !== undefined) {
    if (
      typeof id !== "string" ||
      typeof version !== "string" ||
      typeof revoked !== "boolean" ||
      (reason !== undefined && (typeof reason !== "string" || reason.length > 500))
    ) {
      res.status(400).json({
        error: "id (string), version (string) and revoked (boolean) are required",
      });
      return;
    }
    const result = await setVersionRevoked(
      id,
      version,
      revoked,
      authedUserId(res),
      typeof reason === "string" && reason.trim() ? reason.trim() : undefined,
    );
    if (!result) {
      res.status(404).json({ error: "Not installed from the admin page", code: "NOT_FOUND" });
      return;
    }
    audit(req, res, {
      action: revoked ? "extension.revoke" : "extension.unrevoke",
      outcome: "success",
      target: { type: "extension", id },
      detail: {
        version,
        ...(typeof reason === "string" && reason.trim() ? { reason: reason.trim() } : {}),
      },
    });
    res.json({
      status: result.status,
      extension: result.bundle
        ? adminView(result.bundle)
        : result.rejected
          ? rejectedView(result.rejected)
          : null,
    });
    return;
  }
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
  if (typeof activeVersion === "string") {
    audit(req, res, {
      action: "extension.activate",
      outcome: "success",
      target: { type: "extension", id },
      detail: { version: activeVersion },
    });
  }
  if (typeof enabled === "boolean") {
    audit(req, res, {
      action: enabled ? "extension.enable" : "extension.disable",
      outcome: "success",
      target: { type: "extension", id },
    });
  }
  res.json(adminView(bundle));
});

// --- リポジトリ（ストア） ---
router.get("/admin/repositories", async (_req, res) => {
  res.json(await listRepositorySources());
});

router.post("/admin/repositories", async (req, res) => {
  const { url, name, token } = (req.body ?? {}) as Record<string, unknown>;
  try {
    const source = await addRepositorySource({ url, name, token }, authedUserId(res));
    // トークンは残さない（付けたかどうかだけ）
    audit(req, res, {
      action: "repository.add",
      outcome: "success",
      target: repositoryTarget(source.url),
      detail: { withToken: typeof token === "string" && token.trim().length > 0 },
    });
    res.status(201).json(source);
  } catch (err) {
    sendInstallError(res, err);
  }
});

router.delete("/admin/repositories", async (req, res) => {
  try {
    await removeRepositorySource(req.query.url);
    audit(req, res, {
      action: "repository.remove",
      outcome: "success",
      target: repositoryTarget(String(req.query.url)),
    });
    res.status(204).end();
  } catch (err) {
    sendInstallError(res, err);
  }
});

router.get("/admin/catalog", async (req, res) => {
  await loadInstalledBundles();
  res.json(
    await getCatalog({ refresh: req.query.refresh === "1" || req.query.refresh === "true" }),
  );
});

router.post("/admin/catalog/install", async (req, res) => {
  const { repository, id, version } = (req.body ?? {}) as Record<string, unknown>;
  try {
    const { bundle, reports, signatureAdded } = await installFromRepository(
      { repository, id, version },
      authedUserId(res),
    );
    auditInstall(req, res, { bundle, signatureAdded }, { source: "repository" });
    res
      .status(signatureAdded ? 200 : 201)
      .json({ extension: adminView(bundle), reports, signatureAdded: signatureAdded ?? false });
  } catch (err) {
    auditInstall(
      req,
      res,
      { error: err },
      {
        source: "repository",
        ...(typeof id === "string" ? { id: id.slice(0, 200) } : {}),
        ...(typeof repository === "string" ? { repository: repositoryTarget(repository).id } : {}),
      },
    );
    sendInstallError(res, err);
  }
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
