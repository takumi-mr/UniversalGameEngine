// apps/frontend/src/extensionBundles/remoteExtensions.ts
//
// サーバーにインストールされたビルド済みの拡張機能（バンドル）を読み込んで登録する。
// 拡張機能のコードはページの中では動かさない（ページにはログインのトークンがあり、誰が書いたか分からないコードかもしれないため）:
// - ルール・文言・ヘルプ・効果音・部屋の作成前の準備: サーバー向けのエントリを、サーバーと同じサンドボックス（QuickJS の WASM、
//   browserSandbox.ts）で読む。関数の呼び出しはサンドボックスの中で動き、値は複製で返る
// - 盤面: ブラウザ向けのエントリ（SDK・Vue などをすべて含む。形式 2）を、別オリジン扱いの iframe（boardFrame/）の中で読む。
//   スタイルも iframe の中で読む（ページには足さない）。形式 1 のバンドル（ページの Vue などを借りる）の盤面は出さない（JSON の表示になる）
// 読み込めなかったバンドルはログを出して飛ばす（組み込みのゲームだけでもアプリは動く）。
//
// 一覧には拡張機能の全ての版が載り、active なもの（有効な拡張機能の現行の版）がゲーム一覧に出る。
// - loadRemoteExtensions: active な版を読み込んで現行にする（読み込み済みなら現行に戻すだけ）。active な版が無くなったゲームは一覧から隠す。
//   管理画面でのインストール・更新・無効化に追いつけるよう、何度でも呼べる
// - ensureRemoteGameVersion: 作成済みの部屋・リプレイの版（現行でない版）を、現行を変えずに読み込む
import { gameRegistry, registerExtensions, setCurrentExtensions } from "@engine/extension-host";
import { loadExtensionBundle } from "@engine/sdk/extension/loader";
import {
  ASSET_BASE_GLOBAL,
  hasIsolatedBrowserEntry,
  parseExtensionManifest,
  type ExtensionManifest,
} from "@engine/sdk/extension/bundle";
import type { AnyGameExtension } from "@engine/sdk/ui";
import { isRulesVersionCompatible } from "@engine/sdk";
import { frameBoard } from "@/boardFrame/frameBoard";
import { API_BASE_URL } from "@/config";
import { setHiddenGameTypes } from "@/games/registry";

interface RemoteBundle {
  /** バンドルのファイルの置き場所（API のベース URL からの相対） */
  baseUrl: string;
  /** manifest.json の中身（loadExtensionBundle が検査する） */
  manifest: unknown;
  /** ゲーム一覧に出す現行の版か（無ければ true とみなす） */
  active?: boolean;
}

/** 一覧の取得を待つ上限。サーバーが落ちていてもアプリの起動を止めない */
const LIST_TIMEOUT_MS = 3000;

async function fetchBundleList(apiBase: string): Promise<RemoteBundle[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIST_TIMEOUT_MS);
  try {
    const res = await fetch(new URL("/extensions", apiBase), { signal: controller.signal });
    if (!res.ok) throw new Error(`GET /extensions: ${res.status}`);
    const list: unknown = await res.json();
    return Array.isArray(list) ? (list as RemoteBundle[]) : [];
  } finally {
    clearTimeout(timer);
  }
}

export interface LoadRemoteExtensionsOptions {
  /**
   * サーバー向けのエントリを読み込む（既定はサンドボックス。テストで差し替える）。
   * 返すのはモジュールに見立てた { default }（loadExtensionBundle の importEntry と同じ）
   */
  loadServerEntry?: (manifest: ExtensionManifest, base: URL) => Promise<unknown>;
}

/** SHA-256（hex）。安全でないオリジン（LAN の http）では crypto.subtle が無いので null（確かめない） */
async function sha256Hex(bytes: ArrayBuffer): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** バンドルのファイルを読み、manifest のハッシュと合うか確かめる（サーバーはインストールのときに確かめている） */
async function fetchBundleFile(base: URL, path: string, hash: string | undefined): Promise<string> {
  const res = await fetch(new URL(path, base));
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
  const bytes = await res.arrayBuffer();
  const actual = await sha256Hex(bytes);
  if (actual !== null && actual !== hash) throw new Error(`${path} does not match the manifest`);
  return new TextDecoder().decode(bytes);
}

/** サーバー向けのエントリ（とその下のファイル）をサンドボックスで読み込む */
async function sandboxServerEntry(manifest: ExtensionManifest, base: URL): Promise<unknown> {
  const slash = manifest.serverEntry.lastIndexOf("/");
  const dir = slash < 0 ? "" : manifest.serverEntry.slice(0, slash + 1);
  const paths = Object.keys(manifest.files).filter((p) => p.startsWith(dir) && p.endsWith(".js"));
  const files = new Map(
    await Promise.all(
      paths.map(async (p) => [p, await fetchBundleFile(base, p, manifest.files[p])] as const),
    ),
  );
  const { ExtensionSandbox, browserSandboxEngine } =
    await import("@/extensionBundles/browserSandbox");
  const sandbox = await ExtensionSandbox.create({
    name: `${manifest.id}@${manifest.version}`,
    files,
    engine: browserSandboxEngine(),
    // サーバー向けのエントリが import した画像・音源は、この URL の下のブラウザ向けのファイルを指す（形式 2）
    globals: { [ASSET_BASE_GLOBAL]: base.href },
  });
  return sandbox.importEntry(manifest.serverEntry);
}

const warnedLegacy = new Set<string>();

/**
 * サンドボックスから読んだ拡張機能を、ページで使う形にする。盤面は iframe に載せるものに差し替える（形式 2）。
 * 形式 1 のバンドルは盤面を出さず、サーバー向けのビルドでは URL が正しくない画像・効果音も使わない
 */
function adaptForPage(ext: AnyGameExtension, manifest: ExtensionManifest, base: URL): void {
  const ui = ext.ui;
  if (!ui) return;
  if (hasIsolatedBrowserEntry(manifest)) {
    if (ui.board) {
      const board = frameBoard({
        bundle: {
          baseUrl: base.href,
          id: manifest.id,
          version: manifest.version,
          entry: manifest.entry,
          styles: manifest.styles,
        },
        game: { type: ext.type, version: ext.version },
      });
      ui.board = () => Promise.resolve({ default: board });
    }
    return;
  }
  const key = `${manifest.id}@${manifest.version}`;
  if (!warnedLegacy.has(key)) {
    warnedLegacy.add(key);
    console.warn(
      `[extensions] ${key} was built in the old bundle format (${manifest.format}). ` +
        "Its board is not shown; rebuild it with a newer uge-ext.",
    );
  }
  delete ui.board;
  delete ui.sound;
  if (typeof ui.icon === "function") delete ui.icon;
  if (typeof ui.background === "function") delete ui.background;
}

/** 読み込んだバンドル（id@version → その中身） */
const loadedBundles = new Map<string, AnyGameExtension[]>();

const bundleKey = (manifest: unknown): string | null => {
  if (typeof manifest !== "object" || manifest === null) return null;
  const { id, version } = manifest as { id?: unknown; version?: unknown };
  return typeof id === "string" && typeof version === "string" ? `${id}@${version}` : null;
};

const isActive = (item: RemoteBundle) => item.active !== false;

/** バンドル 1 つを読み込んで登録する（読み込み済みなら中身を返すだけ） */
async function loadBundle(
  item: RemoteBundle,
  apiBase: string,
  loadServerEntry: (manifest: ExtensionManifest, base: URL) => Promise<unknown>,
  makeCurrent: boolean,
): Promise<AnyGameExtension[]> {
  const key = bundleKey(item.manifest);
  const loaded = key ? loadedBundles.get(key) : undefined;
  if (loaded) return loaded;
  const base = new URL(item.baseUrl, apiBase);
  const parsed = parseExtensionManifest(item.manifest);
  const { manifest, extensions } = await loadExtensionBundle<AnyGameExtension>({
    manifest: parsed,
    target: "server",
    importEntry: () => loadServerEntry(parsed, base),
  });
  for (const ext of extensions) adaptForPage(ext, manifest, base);
  // 同じゲームの別の版が登録済みでよいのは、それもサーバーから読み込んだバンドルのとき（サーバーが同じ拡張機能の版であることを
  // 確かめている）。組み込みのゲームと重なるものは登録しない
  const remoteTypes = new Set([...loadedBundles.values()].flat().map((e) => e.type));
  const clash = extensions.find(
    (e) => gameRegistry.getDefinition(e.type) && !remoteTypes.has(e.type),
  );
  if (clash) throw new Error(`[extensions] Game type "${clash.type}" is already registered`);
  registerExtensions(extensions, { allowVersions: true, makeCurrent });
  loadedBundles.set(bundleKey(manifest)!, extensions);
  return extensions;
}

/**
 * サーバーの現行の版を読み込んで現行にする（読み込み済みのものは読み直さない）。今回新しく登録できたゲームの type を返す。
 * 現行の版が一覧に無くなった（無効にされた）ゲームはゲーム一覧から隠す
 */
export async function loadRemoteExtensions(
  apiBase: string,
  { loadServerEntry = sandboxServerEntry }: LoadRemoteExtensionsOptions = {},
): Promise<string[]> {
  let list: RemoteBundle[];
  try {
    list = await fetchBundleList(apiBase);
  } catch (err) {
    console.warn("[extensions] cannot fetch the extension list:", err);
    return [];
  }
  const registered: string[] = [];
  const activeTypes = new Set<string>();
  // 版の古い順に読むと、同じルールの版を置き換えた画面の更新も新しい方が残る
  for (const item of list.filter(isActive)) {
    const key = bundleKey(item.manifest);
    const already = key !== null && loadedBundles.has(key);
    try {
      const extensions = await loadBundle(item, apiBase, loadServerEntry, true);
      if (already) setCurrentExtensions(extensions);
      else registered.push(...extensions.map((e) => e.type));
      for (const e of extensions) activeTypes.add(e.type);
    } catch (err) {
      console.error(`[extensions] failed to load ${item.baseUrl}:`, err);
    }
  }
  setHiddenGameTypes(
    [...loadedBundles.values()]
      .flat()
      .map((e) => e.type)
      .filter((type) => !activeTypes.has(type)),
  );
  return registered;
}

let refreshing: Promise<string[]> | null = null;

/**
 * サーバーの一覧をもう一度読む（管理画面でインストールした・知らないゲームの URL を開いた、など）。
 * 同時に呼ばれたら 1 回にまとめる
 */
export function refreshRemoteExtensions(): Promise<string[]> {
  refreshing ??= loadRemoteExtensions(API_BASE_URL).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/**
 * 作成済みの部屋・リプレイのルールの版（rulesVersion）を動かせる定義が無ければ、サーバーからその版のバンドルを読み込む
 * （現行は変えない）。見つかれば true
 */
export async function ensureRemoteGameVersion(
  type: string,
  rulesVersion: string,
  {
    loadServerEntry = sandboxServerEntry,
    apiBase = API_BASE_URL,
  }: LoadRemoteExtensionsOptions & {
    apiBase?: string;
  } = {},
): Promise<boolean> {
  if (gameRegistry.getDefinitionVersion(type, rulesVersion)) return true;
  let list: RemoteBundle[] = [];
  try {
    list = await fetchBundleList(apiBase);
  } catch (err) {
    console.warn("[extensions] cannot fetch the extension list:", err);
  }
  const gamesOf = (item: RemoteBundle) =>
    ((item.manifest as { games?: { type: string; version: string }[] })?.games ?? []).filter(
      (g) => g.type === type,
    );
  // ちょうど同じ版を入れたバンドル → 互換のある版を入れたバンドル（新しい方）の順に探す
  const exact = list.find((item) => gamesOf(item).some((g) => g.version === rulesVersion));
  const compatible = list
    .filter((item) => gamesOf(item).some((g) => isRulesVersionCompatible(rulesVersion, g.version)))
    .at(-1);
  const item = exact ?? compatible;
  if (item) {
    try {
      await loadBundle(item, apiBase, loadServerEntry, false);
    } catch (err) {
      console.error(`[extensions] failed to load ${item.baseUrl}:`, err);
    }
  }
  return !!gameRegistry.resolveDefinition(type, rulesVersion);
}
