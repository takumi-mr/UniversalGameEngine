// apps/frontend/src/extensions/remoteExtensions.ts
//
// サーバーにインストールされたビルド済みの拡張機能（バンドル）を読み込んで登録する。
// GET /extensions の一覧から、各バンドルのブラウザ向けのエントリを import し、スタイルを <link> で読み込む。
// 読み込めなかったバンドルはログを出して飛ばす（組み込みのゲームだけでもアプリは動く）。
import { registerExtensions } from "@engine/extension-host";
import { loadExtensionBundle } from "@engine/extension-host/bundle";
import { installSharedModules } from "@engine/extension-host/sharedModules";
import { frontendSharedModules } from "@/extensionBundles/sharedModules";

interface RemoteBundle {
  /** バンドルのファイルの置き場所（API のベース URL からの相対） */
  baseUrl: string;
  /** manifest.json の中身（loadExtensionBundle が検査する） */
  manifest: unknown;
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

/** サーバーのバンドルをすべて読み込んで登録する。登録できたゲームの type を返す */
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
  await Promise.all(
    list.map(async (item) => {
      try {
        const base = new URL(item.baseUrl, apiBase);
        const { manifest, extensions } = await loadExtensionBundle({
          manifest: item.manifest,
          target: "browser",
          importEntry: (path) => importModule(new URL(path, base).href),
        });
        for (const style of manifest.styles) addStylesheet(new URL(style, base).href);
        registerExtensions(extensions);
        registered.push(...extensions.map((e) => e.type));
      } catch (err) {
        console.error(`[extensions] failed to load ${item.baseUrl}:`, err);
      }
    }),
  );
  return registered;
}
