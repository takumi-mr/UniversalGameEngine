// packages/extension-builder/repoIndex.ts
//
// uge-ext repo-index: .ugex を並べたディレクトリから、拡張機能のリポジトリ（ストア）のカタログ（uge-repository.json。
// 形式は @engine/sdk/extension/repository）を作る。ホストの管理画面の「ストア」がこれを読み、選んだ版の .ugex を取ってくる。
//
// .ugex ごとに、アーカイブ全体の SHA-256・大きさと manifest を読み、サーバー向けのエントリを読み込んでゲームの説明・絵文字・
// 人数・分類・ロケールごとの名前と説明（ui.messages）を載せる（ストアの画面はバンドルを読み込まずにこれを出す）。
// 読み込めないもの（この版のビルダーより新しい SDK で作った等）は manifest の名前だけを載せ、警告を返す。
//
// url の既定は、カタログのファイルからの相対パス（カタログと .ugex を同じ場所に置く前提）。別の場所に置くなら baseUrl を渡す。
// merge なら、出力先の既存のカタログの版を残し、同じ id・版だけを置き換える（古い版を配り続けるリポジトリ向け）。
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { unzipSync } from "fflate";
import {
  isSafeBundlePath,
  parseExtensionManifest,
  type ExtensionManifest,
} from "@engine/sdk/extension/bundle";
import {
  parseRepositoryIndex,
  REPOSITORY_FORMAT,
  type RepositoryExtension,
  type RepositoryGame,
  type RepositoryIndex,
  type RepositoryVersion,
} from "@engine/sdk/extension/repository";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { SIGNATURE_FILE } from "@engine/sdk/extension/signature";
import { loadServerExtensions } from "@engine/extension-builder/check";
import { compareRulesVersions } from "@engine/sdk";

export interface RepoIndexOptions {
  /** .ugex のファイルか、.ugex を探すディレクトリ（下の階層も探す。node_modules は見ない） */
  inputs: string[];
  /** カタログの出力先（相対 URL の基準） */
  outFile: string;
  /** リポジトリの名前（無ければ既存のカタログの名前、それも無ければ出力先のディレクトリ名） */
  name?: string;
  description?: string;
  /** .ugex の URL の頭（例: https://github.com/o/r/releases/download/v1/）。無ければカタログからの相対パス */
  baseUrl?: string;
  /** 既存のカタログ（outFile）の版を残す */
  merge?: boolean;
  /** 日時（テスト用。既定は今） */
  now?: Date;
}

export interface RepoIndexResult {
  index: RepositoryIndex;
  /** 載せた版（id@version） */
  added: string[];
  warnings: string[];
}

async function findArchives(input: string): Promise<string[]> {
  const info = await stat(input);
  if (info.isFile()) return [resolve(input)];
  const found: string[] = [];
  const entries = await readdir(input, { withFileTypes: true, recursive: true });
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".ugex")) continue;
    const path = resolve(entry.parentPath, entry.name);
    if (path.split(sep).includes("node_modules")) continue;
    found.push(path);
  }
  return found.sort();
}

/** 文字列なら返す（空・長すぎるものは捨てる。カタログの検査で落ちないように） */
const short = (v: unknown, max = 200): string | undefined =>
  typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined;

const count = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1000 ? v : undefined;

/** undefined の項目を落とす */
const compact = <T extends object>(obj: T): T =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;

/** 読み込んだゲームの定義からストアに出す情報を取る */
function gameInfo(ext: AnyGameExtension): RepositoryGame {
  const messages: Record<string, { name?: string; description?: string }> = {};
  for (const [locale, m] of Object.entries(ext.ui?.messages ?? {})) {
    const entry = compact({ name: short(m.name), description: short(m.description, 2000) });
    if (Object.keys(entry).length > 0) messages[locale] = entry;
  }
  return compact({
    type: ext.type,
    version: ext.version,
    name: short(ext.name) ?? ext.type,
    description: short(ext.description, 2000),
    emoji: short(ext.emoji, 32),
    minPlayers: count(ext.minPlayers),
    maxPlayers: count(ext.maxPlayers),
    category: short(ext.ui?.category),
    messages: Object.keys(messages).length > 0 ? messages : undefined,
  });
}

/** .ugex を一時ディレクトリに展開してサーバー向けのエントリを読み込む */
async function loadArchiveGames(files: Record<string, Uint8Array>): Promise<AnyGameExtension[]> {
  const dir = await mkdtemp(join(tmpdir(), "uge-repo-index-"));
  try {
    for (const [name, data] of Object.entries(files)) {
      if (name.endsWith("/")) continue;
      if (!isSafeBundlePath(name)) throw new Error(`unsafe path in the archive: ${name}`);
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), data);
    }
    return await loadServerExtensions(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

interface ArchiveEntry {
  manifest: ExtensionManifest;
  version: RepositoryVersion;
  /** 拡張機能の表示名・説明（ゲームが 1 つならそのゲームの名前と説明） */
  name?: string;
  description?: string;
}

async function readArchive(
  path: string,
  url: string,
  publishedAt: string,
  warnings: string[],
): Promise<ArchiveEntry> {
  const archive = new Uint8Array(await readFile(path));
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(archive);
  } catch {
    throw new Error(`${path} is not a valid .ugex (zip)`);
  }
  const manifestBytes = files["manifest.json"];
  if (!manifestBytes) throw new Error(`${path}: manifest.json is missing`);
  const manifest = parseExtensionManifest(JSON.parse(new TextDecoder().decode(manifestBytes)));

  let signedBy: string | undefined;
  const signature = files[SIGNATURE_FILE];
  if (signature) {
    try {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(signature));
      signedBy = short((parsed as { keyId?: unknown }).keyId, 64);
    } catch {
      warnings.push(`${basename(path)}: signature.json is not valid JSON`);
    }
  } else {
    warnings.push(
      `${basename(path)}: not signed (hosts install only bundles signed with a key they trust)`,
    );
  }

  let games: RepositoryGame[];
  try {
    games = (await loadArchiveGames(files)).map(gameInfo);
  } catch (err) {
    warnings.push(
      `${basename(path)}: could not load the games (${err instanceof Error ? err.message : String(err)}); ` +
        "listing only the names in the manifest",
    );
    games = manifest.games.map((g) => ({ type: g.type, version: g.version, name: g.name }));
  }
  const single = games.length === 1 ? games[0] : undefined;
  return {
    manifest,
    name: single?.name,
    description: single?.description,
    version: compact({
      version: manifest.version,
      sdk: manifest.sdk,
      url,
      sha256: createHash("sha256").update(archive).digest("hex"),
      size: archive.byteLength,
      publishedAt,
      signedBy,
      games,
    }),
  };
}

/** 版の新しい順 */
const byVersionDesc = (a: RepositoryVersion, b: RepositoryVersion) =>
  compareRulesVersions(b.version, a.version);

/** カタログを作る（書き出さない） */
export async function createRepositoryIndex(options: RepoIndexOptions): Promise<RepoIndexResult> {
  const outFile = resolve(options.outFile);
  const now = (options.now ?? new Date()).toISOString();
  const warnings: string[] = [];

  let previous: RepositoryIndex | undefined;
  if (options.merge) {
    try {
      previous = parseRepositoryIndex(JSON.parse(await readFile(outFile, "utf8")));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }

  const archives = [...new Set((await Promise.all(options.inputs.map(findArchives))).flat())];
  if (archives.length === 0) throw new Error("No .ugex files were found");

  const byId = new Map<string, RepositoryExtension>(
    (previous?.extensions ?? []).map((e) => [e.id, structuredClone(e)]),
  );
  const added: string[] = [];
  for (const path of archives) {
    const url = options.baseUrl
      ? new URL(encodeURIComponent(basename(path)), options.baseUrl).toString()
      : relative(dirname(outFile), path).split(sep).map(encodeURIComponent).join("/");
    const entry = await readArchive(path, url, now, warnings);
    const key = `${entry.manifest.id}@${entry.manifest.version}`;
    if (added.includes(key)) throw new Error(`${key} is found twice (${path})`);
    added.push(key);
    const ext = byId.get(entry.manifest.id) ?? { id: entry.manifest.id, versions: [] };
    ext.versions = [
      ...ext.versions.filter((v) => v.version !== entry.manifest.version),
      entry.version,
    ].sort(byVersionDesc);
    // 表示名・説明は一番新しい版のものにする
    if (ext.versions[0] === entry.version) {
      if (entry.name) ext.name = entry.name;
      if (entry.description) ext.description = entry.description;
    }
    byId.set(ext.id, ext);
  }

  const index: RepositoryIndex = compact({
    format: REPOSITORY_FORMAT,
    name: options.name ?? previous?.name ?? (basename(dirname(outFile)) || "Extensions"),
    description: options.description ?? previous?.description,
    updatedAt: now,
    extensions: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)),
  });
  // ホストと同じ検査を通るものだけを書く
  return { index: parseRepositoryIndex(index), added, warnings };
}

/** カタログを作って書き出す */
export async function writeRepositoryIndex(options: RepoIndexOptions): Promise<RepoIndexResult> {
  const result = await createRepositoryIndex(options);
  await mkdir(dirname(resolve(options.outFile)), { recursive: true });
  await writeFile(options.outFile, `${JSON.stringify(result.index, null, 2)}\n`);
  return result;
}
