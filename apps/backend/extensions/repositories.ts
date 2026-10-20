// apps/backend/extensions/repositories.ts
//
// 拡張機能のリポジトリ（ストア）。リポジトリはカタログ（uge-repository.json。形式は @engine/sdk/extension/repository）と
// .ugex を置いた静的なサイトで、管理画面の「ストア」がカタログを並べて探させ、選んだ版の .ugex を取ってきて
// installExtension に渡す（アップロードと同じ検査・署名の確認・適合性テストを通る。信頼はカタログではなく署名で決める）。
//
// リポジトリは環境変数 EXTENSION_REPOSITORIES（画面から外せない）と、管理画面で足したもの（extensionRepo の sources）。
// 取りに行くのは登録したリポジトリのカタログと、そのカタログが指す .ugex だけ（任意の URL をサーバーに読ませない）。
// 取ってきた .ugex はカタログの sha256 と照合する。トークン（非公開のリポジトリ用）はカタログと同じオリジンにだけ付ける。
// 管理画面で足したリポジトリは、サーバーの内側のアドレス（ループバック・プライベートなど）を取りに行かない（networkGuard.ts。
// リダイレクト先も。LAN のリポジトリを使うときは EXTENSION_REPOSITORY_ALLOW_PRIVATE=true）。環境変数のリポジトリは運用者が
// 決めたものなので制限しない。
// 読んだカタログはインスタンスごとに EXTENSION_REPOSITORY_CACHE_MS 覚える（ストアの「再読み込み」で読み直す）。
import { isSdkCompatible } from "@engine/sdk/extension/bundle";
import {
  isHttpUrl,
  parseRepositoryIndex,
  resolveRepositoryUrl,
  type RepositoryExtension,
  type RepositoryGame,
  type RepositoryIndex,
  type RepositoryVersion,
} from "@engine/sdk/extension/repository";
import { compareRulesVersions } from "@engine/sdk";
import {
  EXTENSION_MAX_BYTES,
  EXTENSION_REPOSITORY_CACHE_MS,
  EXTENSION_REPOSITORY_TIMEOUT_MS,
  extensionRepositoryAllowPrivate,
  extensionRepositoryUrls,
} from "@engine/backend/config";
import {
  ExtensionInstallError,
  sha256Hex,
  unpackExtensionArchive,
} from "@engine/backend/extensions/archive";
import { extensionRepo } from "@engine/backend/extensions/extensionStore";
import {
  installExtension,
  listInstalledBundles,
  type InstallResult,
} from "@engine/backend/extensions/installedBundles";
import type { ExtensionSource } from "@engine/backend/extensions/types";
import { assertPublicHost, InternalAddressError } from "@engine/backend/extensions/networkGuard";

/** カタログの大きさの上限（バイト） */
const MAX_INDEX_BYTES = 2 * 1024 * 1024;
/** たどるリダイレクトの上限 */
const MAX_REDIRECTS = 5;

/** 登録したリポジトリ（画面に出す形。トークンは返さない） */
export interface RepositorySourceView {
  url: string;
  name: string | null;
  /** env: EXTENSION_REPOSITORIES（画面から外せない） / admin: 管理画面で足した */
  origin: "env" | "admin";
  hasToken: boolean;
  addedBy: string | null;
  addedAt: string | null;
}

/** ストアに出す 1 つの版 */
export interface CatalogVersionView {
  version: string;
  sdk: string;
  /** このホストの SDK で動かせるか */
  compatible: boolean;
  size: number;
  publishedAt: string | null;
  signedBy: string | null;
  games: RepositoryGame[];
}

/** ストアに出す 1 つの拡張機能（リポジトリと id の組ごと） */
export interface CatalogEntryView {
  repository: string;
  repositoryName: string;
  id: string;
  name: string;
  description: string | null;
  author: string | null;
  homepage: string | null;
  tags: string[];
  /** 入れるならこの版（動かせる版のうち一番新しいもの。無ければ一番新しい版） */
  latest: CatalogVersionView;
  /** 全ての版（新しい順） */
  versions: CatalogVersionView[];
  /** インストール済みの版（無ければ null） */
  installed: {
    versions: string[];
    activeVersion: string | null;
    enabled: boolean;
    source: "store" | "dir";
  } | null;
  /**
   * available: 入れられる / installed: 入れた版が最新 / update: 新しい版がある /
   * incompatible: このホストで動かせる版が無い
   */
  status: "available" | "installed" | "update" | "incompatible";
}

/** リポジトリごとの読み込みの結果 */
export interface CatalogRepositoryView extends RepositorySourceView {
  ok: boolean;
  /** 読めなかった理由 */
  error: string | null;
  /** カタログの name / description */
  title: string | null;
  description: string | null;
  fetchedAt: string | null;
  count: number;
}

export interface CatalogView {
  repositories: CatalogRepositoryView[];
  extensions: CatalogEntryView[];
}

interface CacheEntry {
  at: number;
  index?: RepositoryIndex;
  error?: string;
}
const cache = new Map<string, CacheEntry>();

/** テスト用: 覚えたカタログを捨てる */
export function clearRepositoryCache(): void {
  cache.clear();
}

/** 登録したリポジトリ（環境変数のもの → 管理画面で足したもの。同じ URL は環境変数を優先） */
async function listSources(): Promise<(ExtensionSource & { origin: "env" | "admin" })[]> {
  const fromEnv = extensionRepositoryUrls().map((url) => ({
    url,
    addedBy: "",
    addedAt: "",
    origin: "env" as const,
  }));
  const envUrls = new Set(fromEnv.map((s) => s.url));
  const stored = (await extensionRepo.listSources())
    .filter((s) => !envUrls.has(s.url))
    .map((s) => ({ ...s, origin: "admin" as const }));
  return [...fromEnv, ...stored];
}

const sourceView = (s: ExtensionSource & { origin: "env" | "admin" }): RepositorySourceView => ({
  url: s.url,
  name: s.name ?? null,
  origin: s.origin,
  hasToken: Boolean(s.token),
  addedBy: s.addedBy || null,
  addedAt: s.addedAt || null,
});

export async function listRepositorySources(): Promise<RepositorySourceView[]> {
  return (await listSources()).map(sourceView);
}

const fetchFailed = (url: string, reason: string) =>
  new ExtensionInstallError("REPOSITORY_FETCH_FAILED", 502, `Could not fetch ${url}: ${reason}`);

/** 取りに行き方（リポジトリごと） */
interface FetchPolicy {
  /** カタログと同じオリジンにだけ付けるトークン */
  auth?: { origin: string; token: string };
  /** サーバーの内側のアドレスを断る（管理画面で足したリポジトリ） */
  publicOnly: boolean;
}

/**
 * URL の中身を上限つきで読む。リダイレクトは自分でたどり、トークンは auth.origin と同じオリジンにだけ付ける
 * （fetch に任せると、別のオリジンへのリダイレクトにも Authorization が付くことがある）。
 * publicOnly なら、たどる URL ごとにホストが内側のアドレスでないことを確かめる
 */
async function fetchBytes(url: string, maxBytes: number, policy: FetchPolicy): Promise<Uint8Array> {
  const { auth } = policy;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isHttpUrl(current)) throw fetchFailed(url, `not an http(s) URL: ${current}`);
    if (policy.publicOnly) {
      try {
        await assertPublicHost(current);
      } catch (err) {
        if (err instanceof InternalAddressError) {
          throw new ExtensionInstallError(
            "REPOSITORY_INTERNAL_ADDRESS",
            422,
            `Could not fetch ${url}: ${err.message} (set EXTENSION_REPOSITORY_ALLOW_PRIVATE=true to allow repositories on the local network)`,
          );
        }
        throw fetchFailed(url, err instanceof Error ? err.message : String(err));
      }
    }
    const headers: Record<string, string> = {
      Accept: "application/json, application/octet-stream",
    };
    if (auth && new URL(current).origin === auth.origin) {
      headers.Authorization = `Bearer ${auth.token}`;
    }
    let res: Response;
    try {
      res = await fetch(current, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(EXTENSION_REPOSITORY_TIMEOUT_MS),
      });
    } catch (err) {
      throw fetchFailed(url, err instanceof Error ? err.message : String(err));
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location")!, current).toString();
      await res.body?.cancel();
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw fetchFailed(url, `HTTP ${res.status}`);
    }
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel();
      throw new ExtensionInstallError("TOO_LARGE", 413, `${url} is larger than ${maxBytes} bytes`);
    }
    // 宣言が無い・偽りでも上限で止める
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new ExtensionInstallError(
            "TOO_LARGE",
            413,
            `${url} is larger than ${maxBytes} bytes`,
          );
        }
        chunks.push(value);
      }
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }
  throw fetchFailed(url, "too many redirects");
}

/** 環境変数 EXTENSION_REPOSITORIES のリポジトリか */
const isEnvSource = (url: string) => {
  const normalized = URL.canParse(url) ? new URL(url).toString() : url;
  return extensionRepositoryUrls().some(
    (u) => URL.canParse(u) && new URL(u).toString() === normalized,
  );
};

const policyFor = (source: ExtensionSource): FetchPolicy => ({
  ...(source.token ? { auth: { origin: new URL(source.url).origin, token: source.token } } : {}),
  publicOnly: !extensionRepositoryAllowPrivate() && !isEnvSource(source.url),
});

/** カタログを取ってきて検査する（覚えない） */
async function fetchIndex(source: ExtensionSource): Promise<RepositoryIndex> {
  const bytes = await fetchBytes(source.url, MAX_INDEX_BYTES, policyFor(source));
  try {
    return parseRepositoryIndex(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (err) {
    throw new ExtensionInstallError(
      "INVALID_REPOSITORY",
      422,
      `${source.url} is not a valid repository index: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** 覚えたカタログか、取ってきたカタログ（失敗も覚える。refresh なら読み直す） */
async function loadIndex(source: ExtensionSource, refresh: boolean): Promise<CacheEntry> {
  const hit = cache.get(source.url);
  if (!refresh && hit && Date.now() - hit.at < EXTENSION_REPOSITORY_CACHE_MS) return hit;
  let entry: CacheEntry;
  try {
    entry = { at: Date.now(), index: await fetchIndex(source) };
  } catch (err) {
    entry = { at: Date.now(), error: err instanceof Error ? err.message : String(err) };
  }
  cache.set(source.url, entry);
  return entry;
}

const versionView = (v: RepositoryVersion): CatalogVersionView => ({
  version: v.version,
  sdk: v.sdk,
  compatible: isSdkCompatible(v.sdk),
  size: v.size,
  publishedAt: v.publishedAt ?? null,
  signedBy: v.signedBy ?? null,
  games: v.games,
});

const byVersionDesc = (a: { version: string }, b: { version: string }) =>
  compareRulesVersions(b.version, a.version);

/** 入れるならこの版（動かせる版のうち一番新しいもの） */
function pickVersion(ext: RepositoryExtension): RepositoryVersion | undefined {
  return [...ext.versions].sort(byVersionDesc).find((v) => isSdkCompatible(v.sdk));
}

/** インストール済みの拡張機能（id ごと。読み込んだ版だけ） */
function installedById(): Map<string, NonNullable<CatalogEntryView["installed"]>> {
  const byId = new Map<string, NonNullable<CatalogEntryView["installed"]>>();
  for (const bundle of listInstalledBundles()) {
    const { id, version } = bundle.manifest;
    const entry = byId.get(id) ?? {
      versions: [],
      activeVersion: null,
      enabled: bundle.enabled,
      source: bundle.source,
    };
    entry.versions.push(version);
    if (bundle.active) {
      entry.activeVersion = version;
      entry.enabled = bundle.enabled;
    }
    byId.set(id, entry);
  }
  for (const entry of byId.values()) entry.versions.sort((a, b) => compareRulesVersions(b, a));
  return byId;
}

function entryView(
  source: ExtensionSource,
  index: RepositoryIndex,
  ext: RepositoryExtension,
  installed: CatalogEntryView["installed"],
): CatalogEntryView {
  const versions = [...ext.versions].sort(byVersionDesc).map(versionView);
  const latest = versions.find((v) => v.compatible) ?? versions[0]!;
  const newestInstalled = installed?.versions[0];
  let status: CatalogEntryView["status"];
  if (!latest.compatible) status = installed ? "installed" : "incompatible";
  else if (!newestInstalled) status = "available";
  else status = compareRulesVersions(latest.version, newestInstalled) > 0 ? "update" : "installed";
  const firstGame = latest.games[0];
  return {
    repository: source.url,
    repositoryName: source.name ?? index.name,
    id: ext.id,
    name: ext.name ?? (latest.games.length === 1 && firstGame ? firstGame.name : ext.id),
    description: ext.description ?? null,
    author: ext.author ?? null,
    homepage: ext.homepage ?? null,
    tags: ext.tags ?? [],
    latest,
    versions,
    installed,
    status,
  };
}

/** 全リポジトリのカタログをまとめる（読めないリポジトリは repositories に理由を出し、他は出す） */
export async function getCatalog(options: { refresh?: boolean } = {}): Promise<CatalogView> {
  const sources = await listSources();
  const entries = await Promise.all(sources.map((s) => loadIndex(s, options.refresh ?? false)));
  const installed = installedById();
  const repositories: CatalogRepositoryView[] = [];
  const extensions: CatalogEntryView[] = [];
  sources.forEach((source, i) => {
    const entry = entries[i]!;
    repositories.push({
      ...sourceView(source),
      ok: Boolean(entry.index),
      error: entry.error ?? null,
      title: entry.index?.name ?? null,
      description: entry.index?.description ?? null,
      fetchedAt: new Date(entry.at).toISOString(),
      count: entry.index?.extensions.length ?? 0,
    });
    for (const ext of entry.index?.extensions ?? []) {
      extensions.push(entryView(source, entry.index!, ext, installed.get(ext.id) ?? null));
    }
  });
  return { repositories, extensions };
}

/** URL を正規化する（http(s) でなければ例外） */
function normalizeUrl(url: unknown): string {
  if (typeof url !== "string" || url.length > 2000 || !isHttpUrl(url.trim())) {
    throw new ExtensionInstallError("INVALID_URL", 400, "url must be an http(s) URL");
  }
  return new URL(url.trim()).toString();
}

/**
 * リポジトリを足す。カタログが読めることを確かめてから保存する（読めなければ保存しない）。
 * 同じ URL が既にあれば 409
 */
export async function addRepositorySource(
  input: { url: unknown; name?: unknown; token?: unknown },
  addedBy: string,
): Promise<RepositorySourceView> {
  const url = normalizeUrl(input.url);
  const name =
    typeof input.name === "string" && input.name.trim()
      ? input.name.trim().slice(0, 100)
      : undefined;
  const token =
    typeof input.token === "string" && input.token.trim() ? input.token.trim() : undefined;
  if (token && token.length > 4096) {
    throw new ExtensionInstallError("INVALID_TOKEN", 400, "token is too long");
  }
  if ((await listSources()).some((s) => s.url === url)) {
    throw new ExtensionInstallError("REPOSITORY_EXISTS", 409, `${url} is already added`);
  }
  const source: ExtensionSource = {
    url,
    ...(name ? { name } : {}),
    ...(token ? { token } : {}),
    addedBy,
    addedAt: new Date().toISOString(),
  };
  const index = await fetchIndex(source);
  cache.set(url, { at: Date.now(), index });
  await extensionRepo.putSource(source);
  console.log(`🗂  Extension repository ${url} (${index.name}) added by ${addedBy}`);
  return sourceView({ ...source, origin: "admin" });
}

/** 管理画面で足したリポジトリを外す（環境変数のものは外せない）。インストールした拡張機能はそのまま */
export async function removeRepositorySource(url: unknown): Promise<void> {
  const normalized = normalizeUrl(url);
  if (extensionRepositoryUrls().some((u) => new URL(u).toString() === normalized)) {
    throw new ExtensionInstallError(
      "REPOSITORY_FIXED",
      409,
      "Repositories in EXTENSION_REPOSITORIES cannot be removed here",
    );
  }
  if (!(await extensionRepo.deleteSource(normalized))) {
    throw new ExtensionInstallError("REPOSITORY_NOT_FOUND", 404, `${normalized} is not added`);
  }
  cache.delete(normalized);
}

/**
 * リポジトリの拡張機能をインストールする（version が無ければ動かせる版のうち一番新しいもの）。
 * カタログは読み直して、今のカタログが指す .ugex を取り、sha256 を照合してから installExtension に渡す
 */
export async function installFromRepository(
  input: { repository: unknown; id: unknown; version?: unknown },
  installedBy: string,
): Promise<InstallResult & { version: string }> {
  const url = normalizeUrl(input.repository);
  if (
    typeof input.id !== "string" ||
    (input.version !== undefined && typeof input.version !== "string")
  ) {
    throw new ExtensionInstallError("INVALID_REQUEST", 400, "id (string) is required");
  }
  const source = (await listSources()).find((s) => s.url === url);
  if (!source) {
    throw new ExtensionInstallError("REPOSITORY_NOT_FOUND", 404, `${url} is not added`);
  }
  const index = await fetchIndex(source);
  cache.set(url, { at: Date.now(), index });
  const ext = index.extensions.find((e) => e.id === input.id);
  const target =
    ext &&
    (input.version === undefined
      ? pickVersion(ext)
      : ext.versions.find((v) => v.version === input.version));
  if (!ext || !target) {
    throw new ExtensionInstallError(
      ext && input.version === undefined ? "NO_COMPATIBLE_VERSION" : "NOT_IN_REPOSITORY",
      ext && input.version === undefined ? 422 : 404,
      ext && input.version === undefined
        ? `${input.id} has no version this host can run`
        : `${input.id}${input.version ? `@${input.version}` : ""} is not in ${url}`,
    );
  }
  let archiveUrl: string;
  try {
    archiveUrl = resolveRepositoryUrl(source.url, target.url);
  } catch (err) {
    throw new ExtensionInstallError(
      "INVALID_REPOSITORY",
      422,
      err instanceof Error ? err.message : String(err),
    );
  }
  const archive = await fetchBytes(archiveUrl, EXTENSION_MAX_BYTES, policyFor(source));
  if (sha256Hex(archive) !== target.sha256) {
    throw new ExtensionInstallError(
      "CHECKSUM_MISMATCH",
      502,
      `${archiveUrl} does not match the SHA-256 in the repository index`,
    );
  }
  // カタログが言う id・版と中身が食い違うもの（カタログの誤り）は入れない
  const { manifest } = unpackExtensionArchive(archive, EXTENSION_MAX_BYTES);
  if (manifest.id !== ext.id || manifest.version !== target.version) {
    throw new ExtensionInstallError(
      "INDEX_MISMATCH",
      502,
      `${archiveUrl} contains ${manifest.id}@${manifest.version}, not ${ext.id}@${target.version}`,
    );
  }
  const result = await installExtension(archive, installedBy);
  return { ...result, version: manifest.version };
}
