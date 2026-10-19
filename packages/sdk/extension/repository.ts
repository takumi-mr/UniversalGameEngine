// packages/sdk/extension/repository.ts
//
// 拡張機能のリポジトリ（ストア）のカタログの形式。リポジトリは .ugex と、その一覧のカタログ（uge-repository.json）を
// 置いた静的なサイト（GitHub のリリース・GitHub Pages・S3 など）で、ホストの管理画面の「ストア」がカタログを読み、
// 選んだ版の .ugex を取ってきてインストールする（アップロードと同じ検査・署名の確認・適合性テストを通る）。
// カタログはビルダーの `uge-ext repo-index` が .ugex から作る。
//
// カタログは「どこに何があるか」を教えるだけで、信頼の根拠ではない（信頼するかは .ugex の署名で決める）。
// sha256 は、カタログが指す .ugex と取ってきたものが同じかを確かめるために使う（途中で差し替わっていないか）。
//
// 形:
//   {
//     "format": 1,
//     "name": "リポジトリの名前",
//     "description": "…",                       任意
//     "updatedAt": "2026-10-19T00:00:00.000Z",  任意
//     "extensions": [
//       {
//         "id": "@scope/uge-ext-foo",           manifest.id
//         "name": "Foo", "description": "…",     表示名・説明（任意。無ければゲームの名前）
//         "author": "…", "homepage": "https://…", "tags": ["…"],   任意
//         "versions": [
//           {
//             "version": "1.2.0", "sdk": "0.1.15",           manifest.version / manifest.sdk
//             "url": "foo-1.2.0.ugex",                       カタログからの相対 URL か絶対 URL（http / https）
//             "sha256": "<.ugex 全体の SHA-256>", "size": 12345,
//             "publishedAt": "…", "signedBy": "<keyId>",     任意
//             "games": [{ "type": "foo", "version": "1.0.0", "name": "Foo",
//                         "description": "…", "emoji": "🎲", "minPlayers": 2, "maxPlayers": 4,
//                         "category": "Board Games",
//                         "messages": { "ja": { "name": "…", "description": "…" } } }]
//           }
//         ]
//       }
//     ]
//   }
//
// このファイルは実行時の依存を持たない（バックエンド・フロント・ビルダーのどれからも読む）。

/** カタログの形式のバージョン。形式を変えたら上げる */
export const REPOSITORY_FORMAT = 1;

/** カタログの既定のファイル名（uge-ext repo-index の出力の既定） */
export const REPOSITORY_INDEX_FILE = "uge-repository.json";

/** ロケールごとの名前・説明（ゲームの ui.messages の name / description） */
export interface RepositoryGameMessages {
  name?: string;
  description?: string;
}

/** 版に入っているゲーム（ストアの画面に出す） */
export interface RepositoryGame {
  type: string;
  /** ルールのバージョン */
  version: string;
  name: string;
  description?: string;
  emoji?: string;
  minPlayers?: number;
  maxPlayers?: number;
  /** GameCategory（"Board Games" など） */
  category?: string;
  messages?: Record<string, RepositoryGameMessages>;
}

/** 拡張機能の 1 つの版 */
export interface RepositoryVersion {
  version: string;
  /** ビルドに使った SDK の版（ホストが動かせるかを isSdkCompatible で照合する） */
  sdk: string;
  /** .ugex の URL（カタログからの相対か、http / https の絶対 URL） */
  url: string;
  /** .ugex 全体の SHA-256（hex） */
  sha256: string;
  /** .ugex の大きさ（バイト） */
  size: number;
  /** ISO 8601 */
  publishedAt?: string;
  /** 署名した鍵の keyId（表示用。信頼するかはインストール時に署名そのもので決める） */
  signedBy?: string;
  games: RepositoryGame[];
}

/** 拡張機能 1 つ（id ごと） */
export interface RepositoryExtension {
  id: string;
  name?: string;
  description?: string;
  author?: string;
  homepage?: string;
  tags?: string[];
  versions: RepositoryVersion[];
}

export interface RepositoryIndex {
  format: typeof REPOSITORY_FORMAT;
  name: string;
  description?: string;
  updatedAt?: string;
  extensions: RepositoryExtension[];
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+].*)?$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** 文字列の項目の長さの上限（画面に出すだけなので、長すぎるものは切らずに断る） */
const MAX_TEXT = 2000;
const MAX_SHORT = 200;
/** 1 つのカタログに載せられる数の上限（読むのを重くしない） */
const MAX_EXTENSIONS = 1000;
const MAX_VERSIONS = 200;
const MAX_GAMES = 100;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** http / https の URL か（javascript: などを画面のリンクにしない） */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * カタログを検査して RepositoryIndex にする。不正なら理由つきで例外。
 * 知らない項目は落とす（新しい形式の項目を古いホストが読んでも壊れないように、format が同じ間は足すだけにする）
 */
export function parseRepositoryIndex(value: unknown): RepositoryIndex {
  const fail = (msg: string): never => {
    throw new Error(`[repository] ${msg}`);
  };
  const text = (obj: Record<string, unknown>, key: string, at: string, max = MAX_SHORT) => {
    const v = obj[key];
    if (typeof v !== "string" || v.length === 0 || v.length > max)
      return fail(`${at}.${key} must be a string (1-${max} chars)`);
    return v;
  };
  const optText = (obj: Record<string, unknown>, key: string, at: string, max = MAX_SHORT) =>
    obj[key] === undefined ? undefined : text(obj, key, at, max);
  const optCount = (obj: Record<string, unknown>, key: string, at: string) => {
    const v = obj[key];
    if (v === undefined) return undefined;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 1000)
      return fail(`${at}.${key} must be an integer`);
    return v;
  };
  const list = (v: unknown, at: string, max: number): unknown[] => {
    if (!Array.isArray(v)) return fail(`${at} must be an array`);
    if (v.length > max) return fail(`${at} has more than ${max} items`);
    return v;
  };
  /** undefined の項目を落とす（JSON に戻したときと同じ形にする） */
  const compact = <T extends object>(obj: T): T =>
    Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;

  const parseMessages = (v: unknown, at: string) => {
    if (v === undefined) return undefined;
    if (!isRecord(v)) return fail(`${at} must be an object`);
    const out: Record<string, RepositoryGameMessages> = {};
    for (const [locale, m] of Object.entries(v)) {
      if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(locale))
        return fail(`${at}: invalid locale ${locale}`);
      if (!isRecord(m)) return fail(`${at}.${locale} must be an object`);
      out[locale] = compact({
        name: optText(m, "name", `${at}.${locale}`),
        description: optText(m, "description", `${at}.${locale}`, MAX_TEXT),
      });
    }
    return out;
  };

  const parseGame = (g: unknown, at: string): RepositoryGame => {
    if (!isRecord(g)) return fail(`${at} must be an object`);
    const version = text(g, "version", at);
    if (!SEMVER.test(version)) fail(`${at}.version must be semver: ${version}`);
    return compact({
      type: text(g, "type", at),
      version,
      name: text(g, "name", at),
      description: optText(g, "description", at, MAX_TEXT),
      emoji: optText(g, "emoji", at, 32),
      minPlayers: optCount(g, "minPlayers", at),
      maxPlayers: optCount(g, "maxPlayers", at),
      category: optText(g, "category", at),
      messages: parseMessages(g.messages, `${at}.messages`),
    });
  };

  const parseVersion = (v: unknown, at: string): RepositoryVersion => {
    if (!isRecord(v)) return fail(`${at} must be an object`);
    const version = text(v, "version", at);
    if (!SEMVER.test(version)) fail(`${at}.version must be semver: ${version}`);
    const sdk = text(v, "sdk", at);
    if (!SEMVER.test(sdk)) fail(`${at}.sdk must be semver: ${sdk}`);
    const url = text(v, "url", at, MAX_TEXT);
    // 相対 URL か http(s) の絶対 URL だけ（file: などをホストに読ませない）
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(url) && !isHttpUrl(url))
      fail(`${at}.url must be relative or http(s): ${url}`);
    const sha256 = text(v, "sha256", at);
    if (!SHA256_HEX.test(sha256)) fail(`${at}.sha256 must be a sha256 hex`);
    const size = v.size;
    if (typeof size !== "number" || !Number.isInteger(size) || size <= 0)
      fail(`${at}.size must be a positive integer`);
    const games = list(v.games, `${at}.games`, MAX_GAMES).map((g, i) =>
      parseGame(g, `${at}.games[${i}]`),
    );
    if (games.length === 0) fail(`${at}.games must not be empty`);
    return compact({
      version,
      sdk,
      url,
      sha256,
      size: size as number,
      publishedAt: optText(v, "publishedAt", at),
      signedBy: optText(v, "signedBy", at),
      games,
    });
  };

  const parseExtension = (e: unknown, at: string): RepositoryExtension => {
    if (!isRecord(e)) return fail(`${at} must be an object`);
    const homepage = optText(e, "homepage", at, MAX_TEXT);
    if (homepage !== undefined && !isHttpUrl(homepage))
      fail(`${at}.homepage must be an http(s) URL`);
    const tags =
      e.tags === undefined
        ? undefined
        : list(e.tags, `${at}.tags`, 20).map((t, i) => {
            if (typeof t !== "string" || t.length === 0 || t.length > 40)
              return fail(`${at}.tags[${i}] must be a short string`);
            return t;
          });
    const versions = list(e.versions, `${at}.versions`, MAX_VERSIONS).map((v, i) =>
      parseVersion(v, `${at}.versions[${i}]`),
    );
    if (versions.length === 0) fail(`${at}.versions must not be empty`);
    const seen = new Set<string>();
    for (const v of versions) {
      if (seen.has(v.version)) fail(`${at}: version ${v.version} is listed twice`);
      seen.add(v.version);
    }
    return compact({
      id: text(e, "id", at),
      name: optText(e, "name", at),
      description: optText(e, "description", at, MAX_TEXT),
      author: optText(e, "author", at),
      homepage,
      tags,
      versions,
    });
  };

  if (!isRecord(value)) return fail("must be an object");
  if (value.format !== REPOSITORY_FORMAT) return fail(`unsupported format ${String(value.format)}`);
  const extensions = list(value.extensions, "extensions", MAX_EXTENSIONS).map((e, i) =>
    parseExtension(e, `extensions[${i}]`),
  );
  const ids = new Set<string>();
  for (const e of extensions) {
    if (ids.has(e.id)) fail(`extension ${e.id} is listed twice`);
    ids.add(e.id);
  }
  return compact({
    format: REPOSITORY_FORMAT,
    name: text(value, "name", "index"),
    description: optText(value, "description", "index", MAX_TEXT),
    updatedAt: optText(value, "updatedAt", "index"),
    extensions,
  });
}

/** 版の url をカタログの URL から解決する（相対 URL はカタログの場所から）。http(s) でなければ例外 */
export function resolveRepositoryUrl(indexUrl: string, url: string): string {
  const resolved = new URL(url, indexUrl).toString();
  if (!isHttpUrl(resolved)) throw new Error(`[repository] not an http(s) URL: ${resolved}`);
  return resolved;
}
