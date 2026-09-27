// apps/backend/extensions/installedBundles.ts
//
// EXTENSIONS_DIR に置かれたビルド済みの拡張機能（バンドル）を読み込み、ゲームとして登録する。
// サーバー（server.ts）と AI ワーカー（ai-worker.ts）がそれぞれ起動時に呼ぶ（Worker はレジストリを共有しないため）。
// 読み込めなかったバンドルはログを出して飛ばす（1 つの壊れたバンドルでサーバー全体を止めない）。
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionManifest } from "@engine/sdk/extension/bundle";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { registerExtensions } from "@engine/extension-host";
import { loadExtensionBundle } from "@engine/extension-host/bundle";
import { coreSharedModules, installSharedModules } from "@engine/extension-host/sharedModules";
import { EXTENSIONS_DIR } from "@engine/backend/config";

export interface InstalledBundle {
  /** EXTENSIONS_DIR の下のディレクトリ名（配信 URL に使う） */
  dirName: string;
  manifest: ExtensionManifest;
}

const installed: InstalledBundle[] = [];
let loading: Promise<InstalledBundle[]> | null = null;

async function readBundleDirs(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch (err) {
    // ディレクトリが無いのは「何も入れていない」だけ
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/**
 * dir の直下のバンドルを読み込んで register に渡す（テストでは登録先を差し替える）。
 * 読み込めたものを返す
 */
export async function loadBundlesFromDir(
  dir: string,
  register: (extensions: readonly AnyGameExtension[]) => void = registerExtensions,
): Promise<InstalledBundle[]> {
  installSharedModules(coreSharedModules);
  const loaded: InstalledBundle[] = [];
  for (const dirName of await readBundleDirs(dir)) {
    const root = join(dir, dirName);
    let manifestJson: unknown;
    try {
      manifestJson = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue; // バンドルでないディレクトリ
      console.error(`[extensions] ${dirName}: cannot read manifest.json:`, err);
      continue;
    }
    try {
      const { manifest, extensions } = await loadExtensionBundle({
        manifest: manifestJson,
        target: "server",
        importEntry: (path) => import(pathToFileURL(join(root, path)).href),
      });
      register(extensions);
      loaded.push({ dirName, manifest });
      const games = manifest.games.map((g) => `${g.type}@${g.version}`).join(", ");
      console.log(`🧩 Extension ${manifest.id}@${manifest.version} loaded (${games})`);
    } catch (err) {
      console.error(`[extensions] ${dirName}: failed to load:`, err);
    }
  }
  return loaded;
}

/**
 * EXTENSIONS_DIR のバンドルを読み込んで登録する。何度呼んでも読み込みは 1 回だけ（同じ Promise を返す）
 */
export function loadInstalledBundles(dir: string = EXTENSIONS_DIR): Promise<InstalledBundle[]> {
  loading ??= loadBundlesFromDir(dir).then((loaded) => {
    installed.push(...loaded);
    return installed;
  });
  return loading;
}

/** 読み込めたバンドルの一覧（読み込み順） */
export function listInstalledBundles(): readonly InstalledBundle[] {
  return installed;
}
