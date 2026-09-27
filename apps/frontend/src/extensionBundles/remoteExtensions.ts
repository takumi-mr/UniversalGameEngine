// apps/frontend/src/extensionBundles/remoteExtensions.ts
//
// サーバーにインストールされたビルド済みの拡張機能（バンドル）を読み込んで登録する。
// GET /extensions の一覧から、各バンドルのブラウザ向けのエントリを import し、スタイルを <link> で読み込む。
// 読み込めなかったバンドルはログを出して飛ばす（組み込みのゲームだけでもアプリは動く）。
//
// 一覧には拡張機能の全ての版が載り、active なもの（有効な拡張機能の現行の版）がゲーム一覧に出る。
// - loadRemoteExtensions: active な版を読み込んで現行にする（読み込み済みなら現行に戻すだけ）。active な版が無くなったゲームは一覧から隠す。
//   管理画面でのインストール・更新・無効化に追いつけるよう、何度でも呼べる
// - ensureRemoteGameVersion: 作成済みの部屋・リプレイの版（現行でない版）を、現行を変えずに読み込む
import { gameRegistry, registerExtensions, setCurrentExtensions } from "@engine/extension-host";
import { loadExtensionBundle } from "@engine/sdk/extension/loader";
import { installSharedModules } from "@engine/extension-host/sharedModules";
import type { AnyGameExtension } from "@engine/sdk/ui";
import { isRulesVersionCompatible } from "@engine/sdk";
import { frontendSharedModules } from "@/extensionBundles/sharedModules";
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

const addedStyles = new Set<string>();

function addStylesheet(href: string): void {
  if (addedStyles.has(href)) return;
  addedStyles.add(href);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.dataset.ugeExtension = href;
  document.head.appendChild(link);
}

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
  /** URL のモジュールを import する（テストで差し替える） */
  importModule?: (url: string) => Promise<unknown>;
}

const importFromUrl = (url: string): Promise<unknown> => import(/* @vite-ignore */ url);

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
  importModule: (url: string) => Promise<unknown>,
  makeCurrent: boolean,
): Promise<AnyGameExtension[]> {
  const key = bundleKey(item.manifest);
  const loaded = key ? loadedBundles.get(key) : undefined;
  if (loaded) return loaded;
  const base = new URL(item.baseUrl, apiBase);
  const { manifest, extensions } = await loadExtensionBundle<AnyGameExtension>({
    manifest: item.manifest,
    target: "browser",
    importEntry: (path) => importModule(new URL(path, base).href),
  });
  for (const style of manifest.styles) addStylesheet(new URL(style, base).href);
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
  { importModule = importFromUrl }: LoadRemoteExtensionsOptions = {},
): Promise<string[]> {
  installSharedModules(frontendSharedModules);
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
      const extensions = await loadBundle(item, apiBase, importModule, true);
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
    importModule = importFromUrl,
    apiBase = API_BASE_URL,
  }: LoadRemoteExtensionsOptions & {
    apiBase?: string;
  } = {},
): Promise<boolean> {
  if (gameRegistry.getDefinitionVersion(type, rulesVersion)) return true;
  installSharedModules(frontendSharedModules);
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
      await loadBundle(item, apiBase, importModule, false);
    } catch (err) {
      console.error(`[extensions] failed to load ${item.baseUrl}:`, err);
    }
  }
  return !!gameRegistry.resolveDefinition(type, rulesVersion);
}
