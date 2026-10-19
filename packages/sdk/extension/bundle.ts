// packages/sdk/extension/bundle.ts
//
// ビルド済みの拡張機能（バンドル）とホストの契約。ビルダー（@engine/extension-builder）が作り、ホストが実行時に読み込む。
//
// バンドルの中身:
//   manifest.json   ExtensionManifest
//   index.js        ブラウザ向けのエントリ（ESM）。拡張機能の index.ts と同じく AnyGameExtension[] を default export する。
//                   盤面・効果音は遅延チャンク（chunks/*.js）。形式 2 からは SDK・Vue・React などをすべて含む（共有しない）。
//                   ホストは盤面の iframe（別オリジン扱いの sandbox）の中でだけ読み込み、ページでは読み込まない
//   *.css           画面のスタイル（manifest.styles。盤面の iframe が画面を出す前に読み込む）
//   server/index.js サーバー向けのエントリ（盤面は空）。ルールはサーバーが正本として動かすので、ブラウザ向けに置き換えられた
//                   依存では動かさない。ホストはこれをサンドボックス（@engine/extension-sandbox。QuickJS）で動かすので、
//                   Node の組み込みは import できない（ビルダーが断る）。import できるのは共有モジュールと server/ の下のファイルだけ
//
// 共有モジュール: サーバー向けのエントリでは、SDK・zod（サブゲームの解決などホストと同じ実体でなければ壊れるもの）を
// バンドルに含めず、ホスト（サンドボックス）が提供する。ビルダーは `import ... from "@engine/sdk"` を
// `await globalThis.__UGE_SHARED__.import("@engine/sdk")` に書き換えるので、ホストは読み込む前に {@link SharedModuleRegistry} を置いておく。
// ブラウザ向けのエントリは、形式 1 では Vue なども共有モジュールとしてホストのページから受け取っていたが、形式 2 では何も共有しない
// （盤面の iframe の中には渡すものが無い。ホストのライブラリの版にも縛られない）。
// ホストのページはルール・文言・ヘルプ・効果音をサーバー向けのエントリからサンドボックス（QuickJS）で読む。サーバー向けのエントリが
// import した画像・音源は {@link ASSET_BASE_GLOBAL} + ブラウザ向けのビルドの中のパス（形式 2）になるので、ホストはバンドルの URL を置いてから読み込む。
// このファイルは実行時の依存を持たない（バックエンド・フロント・ビルダーのどれからも読む）。

/** SDK のバージョン。バンドルは作ったときの SDK のバージョンを manifest.sdk に持ち、ホストは {@link isSdkCompatible} で照合する */
export const SDK_VERSION = "0.1.17";

/**
 * manifest の形式のバージョン。形式を変えたら上げる。
 *   1: ブラウザ向けのエントリが Vue などをホストのページから受け取る（共有モジュール）
 *   2: ブラウザ向けのエントリはすべてを含み、盤面の iframe の中でだけ読み込む。サーバー向けのエントリの画像・音源は {@link ASSET_BASE_GLOBAL} から
 * ホストはどちらも読める（形式 1 のブラウザ向けのエントリはページでも iframe でも読み込まないので、盤面は出ない。ルールは動く）
 */
export const BUNDLE_FORMAT = 2;

/** 読める形式 */
export const SUPPORTED_BUNDLE_FORMATS: readonly number[] = [1, 2];

/** ブラウザ向けのエントリを盤面の iframe で読めるか（すべてを含んでいるか） */
export const hasIsolatedBrowserEntry = (manifest: Pick<ExtensionManifest, "format">): boolean =>
  manifest.format >= 2;

/**
 * サーバー向けのエントリが import した画像・音源の URL の前に付ける値を置く globalThis のキー（形式 2）。
 * ホストのページはバンドルの置き場所（`.../extensions/files/<dir>/`）を置いてからサンドボックスで読み込む。
 * サーバーは画面を出さないので置かない（URL は使わない）
 */
export const ASSET_BASE_GLOBAL = "__UGE_ASSET_BASE__";

/** バンドルがホストから受け取るモジュールを引く窓口を置く globalThis のキー */
export const SHARED_MODULES_GLOBAL = "__UGE_SHARED__";

/** globalThis.__UGE_SHARED__ の形 */
export interface SharedModuleRegistry {
  import(id: string): Promise<unknown>;
}

/**
 * ホストが提供する（バンドルに含めない）モジュール。これ以外の import はバンドルに含める。
 * SDK は公開しているエントリだけ（それ以外の @engine/sdk/... を import するとビルドが失敗する）。
 * どのホストがどれを提供するかは実行環境しだい（バックエンドは Vue・three・React を提供しないので、
 * それらはエントリから直接 import せず、盤面の遅延チャンクの中だけで使う）
 */
export const SHARED_MODULE_IDS = [
  "@engine/sdk",
  "@engine/sdk/extension/bundle",
  "@engine/sdk/helpers/ScenarioEngine",
  "@engine/sdk/prediction",
  "@engine/sdk/ui",
  "@engine/sdk/ui/GameUI",
  "@engine/sdk/ui/board",
  "@engine/sdk/ui/vueBoard",
  "@engine/sdk/ui/three/BaseThreeUI",
  "@engine/sdk/ui/session",
  "@engine/sdk/react",
  "vue",
  "vue-i18n",
  "vuetify",
  "three",
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
  "zod",
] as const;

export type SharedModuleId = (typeof SHARED_MODULE_IDS)[number];

const SHARED_MODULE_SET: ReadonlySet<string> = new Set(SHARED_MODULE_IDS);

export function isSharedModuleId(id: string): id is SharedModuleId {
  return SHARED_MODULE_SET.has(id);
}

/**
 * SDK の公開名（GitHub Packages の npm レジストリ）。ワークスペースの中では @engine/sdk だが、
 * リポジトリの外の作者はこの名前でインストールして import する。ビルダーは {@link toSharedModuleId} で
 * 共有モジュールの ID（@engine/sdk/...）に直すので、どちらの名前で書いたバンドルも同じホストで動く
 */
export const SDK_PACKAGE_NAME = "@takumi-mr/uge-sdk";

/** ワークスペースの中の SDK の名前（共有モジュールの ID に使う） */
export const SDK_WORKSPACE_NAME = "@engine/sdk";

/** import の指定子を共有モジュールの ID に直す（公開名の SDK → @engine/sdk）。SDK 以外はそのまま */
export function toSharedModuleId(specifier: string): string {
  if (specifier === SDK_PACKAGE_NAME) return SDK_WORKSPACE_NAME;
  if (specifier.startsWith(`${SDK_PACKAGE_NAME}/`)) {
    return SDK_WORKSPACE_NAME + specifier.slice(SDK_PACKAGE_NAME.length);
  }
  return specifier;
}

/** SDK の公開しているエントリ（パッケージ内のパス。"" はルート）。公開用の package.json の exports の元 */
export const SDK_PUBLIC_ENTRIES: readonly string[] = SHARED_MODULE_IDS.filter(
  (id) => id === SDK_WORKSPACE_NAME || id.startsWith(`${SDK_WORKSPACE_NAME}/`),
).map((id) => id.slice(SDK_WORKSPACE_NAME.length + 1));

/** バンドルに入っているゲーム（manifest に載せ、読み込んだエントリの中身と照合する） */
export interface ManifestGame {
  type: string;
  /** ルールのバージョン（GameDefinition.version） */
  version: string;
  name: string;
}

export interface ExtensionManifest {
  /** 形式のバージョン（{@link SUPPORTED_BUNDLE_FORMATS} のどれか） */
  format: number;
  /** 拡張機能の ID（package.json の name） */
  id: string;
  /** 拡張機能のバージョン（package.json の version） */
  version: string;
  /** ビルドに使った SDK のバージョン */
  sdk: string;
  /** ブラウザ向けのエントリ（バンドルのルートからの相対パス） */
  entry: string;
  /** サーバー（バックエンド・AI ワーカー）向けのエントリ */
  serverEntry: string;
  /** 画面を出す前に読み込むスタイル（相対パス） */
  styles: string[];
  games: ManifestGame[];
  /** バンドル内の全ファイルの SHA-256（hex）。改ざん検知・署名の土台 */
  files: Record<string, string>;
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+].*)?$/;

function parseSemver(v: string): [number, number, number] | null {
  const m = SEMVER.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/**
 * バンドルを作った SDK（bundleSdk）で、このホストの SDK（hostSdk）が動かせるか。
 * メジャーが同じ（0.x はマイナーまで同じ）で、ホストの方が新しいか同じ（バンドルが後から足された API を使っているかもしれないため）
 */
export function isSdkCompatible(bundleSdk: string, hostSdk: string = SDK_VERSION): boolean {
  const b = parseSemver(bundleSdk);
  const h = parseSemver(hostSdk);
  if (!b || !h) return false;
  if (b[0] !== h[0]) return false;
  if (b[0] === 0 && b[1] !== h[1]) return false;
  for (let i = 0; i < 3; i++) {
    if (h[i]! !== b[i]!) return h[i]! > b[i]!;
  }
  return true;
}

/** バンドル内の相対パスとして安全か（絶対パス・親ディレクトリ・URL を拒否する） */
export function isSafeBundlePath(path: string): boolean {
  if (path.length === 0 || path.length > 256) return false;
  if (path.startsWith("/") || path.includes("\\") || path.includes(":")) return false;
  return path.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** manifest.json を検査して ExtensionManifest にする。不正なら理由つきで例外 */
export function parseExtensionManifest(value: unknown): ExtensionManifest {
  const fail = (msg: string): never => {
    throw new Error(`[manifest] ${msg}`);
  };
  if (!isRecord(value)) return fail("must be an object");
  const format = value.format;
  if (typeof format !== "number" || !SUPPORTED_BUNDLE_FORMATS.includes(format)) {
    return fail(`unsupported format ${String(format)}`);
  }
  const str = (key: string): string => {
    const v = value[key];
    if (typeof v !== "string" || v.length === 0) return fail(`"${key}" must be a string`);
    return v;
  };
  const id = str("id");
  const version = str("version");
  if (!parseSemver(version)) fail(`"version" must be semver: ${version}`);
  const sdk = str("sdk");
  if (!parseSemver(sdk)) fail(`"sdk" must be semver: ${sdk}`);
  const entry = str("entry");
  if (!isSafeBundlePath(entry)) fail(`"entry" is not a safe relative path: ${entry}`);
  const serverEntry = str("serverEntry");
  if (!isSafeBundlePath(serverEntry))
    fail(`"serverEntry" is not a safe relative path: ${serverEntry}`);

  const styles = value.styles ?? [];
  if (!Array.isArray(styles) || !styles.every((s) => typeof s === "string" && isSafeBundlePath(s)))
    fail(`"styles" must be safe relative paths`);

  if (!Array.isArray(value.games) || value.games.length === 0)
    fail(`"games" must be a non-empty array`);
  const games = (value.games as unknown[]).map((g, i): ManifestGame => {
    if (!isRecord(g)) return fail(`games[${i}] must be an object`);
    const { type, version: rulesVersion, name } = g;
    if (typeof type !== "string" || typeof rulesVersion !== "string" || typeof name !== "string")
      return fail(`games[${i}] must have type / version / name`);
    return { type, version: rulesVersion, name };
  });

  const files = value.files ?? {};
  if (!isRecord(files)) return fail(`"files" must be an object`);
  for (const [path, hash] of Object.entries(files)) {
    if (!isSafeBundlePath(path)) fail(`files: unsafe path ${path}`);
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash))
      fail(`files: ${path} must have a sha256 hex`);
  }

  return {
    format,
    id,
    version,
    sdk,
    entry,
    serverEntry,
    styles: styles as string[],
    games,
    files: files as Record<string, string>,
  };
}
