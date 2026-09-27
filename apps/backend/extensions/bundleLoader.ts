// apps/backend/extensions/bundleLoader.ts
//
// ディスク上のビルド済みの拡張機能（バンドル）を読み込む部品。ストア（リポジトリ）には触らないので、
// サーバー本体（installedBundles.ts）と AI ワーカーの両方から使える。
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionManifest } from "@engine/sdk/extension/bundle";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { registerExtensions } from "@engine/extension-host";
import { loadExtensionBundle } from "@engine/sdk/extension/loader";
import { coreSharedModules, installSharedModules } from "@engine/extension-host/sharedModules";
import type { UnpackedBundle } from "@engine/backend/extensions/archive";

export interface LoadedBundleDir {
  /** 配信 URL のキー（EXTENSIONS_DIR ならディレクトリ名） */
  dirName: string;
  /** バンドルのディレクトリ（絶対パス） */
  root: string;
  manifest: ExtensionManifest;
  extensions: AnyGameExtension[];
}

export type RegisterExtensions = (extensions: readonly AnyGameExtension[]) => void;

/** root のバンドル（manifest.json + サーバー向けのエントリ）を読み込む。登録はしない */
export async function readBundleAt(
  root: string,
): Promise<{ manifest: ExtensionManifest; extensions: AnyGameExtension[] }> {
  installSharedModules(coreSharedModules);
  const manifestJson: unknown = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
  return loadExtensionBundle<AnyGameExtension>({
    manifest: manifestJson,
    target: "server",
    importEntry: (path) => import(pathToFileURL(join(root, path)).href),
  });
}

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
 * 壊れたバンドルはログを出して飛ばす（1 つの壊れたバンドルでサーバー全体を止めない）。読み込めたものを返す
 */
export async function loadBundlesFromDir(
  dir: string,
  register: RegisterExtensions = registerExtensions,
): Promise<LoadedBundleDir[]> {
  const loaded: LoadedBundleDir[] = [];
  for (const dirName of await readBundleDirs(dir)) {
    const root = join(dir, dirName);
    try {
      await readFile(join(root, "manifest.json"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue; // バンドルでないディレクトリ
    }
    try {
      const { manifest, extensions } = await readBundleAt(root);
      register(extensions);
      loaded.push({ dirName, root, manifest, extensions });
      const games = manifest.games.map((g) => `${g.type}@${g.version}`).join(", ");
      console.log(`🧩 Extension ${manifest.id}@${manifest.version} loaded (${games})`);
    } catch (err) {
      console.error(`[extensions] ${dirName}: failed to load:`, err);
    }
  }
  return loaded;
}

/**
 * 展開済みの（archive.ts で検査した）バンドルをディスクに書き出す。
 * いったん隣の一時ディレクトリに書いてから置き換えるので、途中で落ちても中途半端なバンドルは残らない
 */
export async function writeUnpackedBundle(bundle: UnpackedBundle, root: string): Promise<void> {
  const staging = `${root}.staging-${process.pid}-${Date.now()}`;
  await rm(staging, { recursive: true, force: true });
  for (const [path, data] of bundle.files) {
    const file = join(staging, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data);
  }
  await rm(root, { recursive: true, force: true });
  await mkdir(dirname(root), { recursive: true });
  await rename(staging, root);
}

/** ストアのバンドルを展開する置き場所の名前（id・バージョン・アーカイブのハッシュごとに別） */
export function cacheDirName(manifest: Pick<ExtensionManifest, "id" | "version">, sha256: string) {
  const id = manifest.id.replace(/^@/, "").replace(/[^A-Za-z0-9._-]+/g, "-");
  return `${id}-${manifest.version}-${sha256.slice(0, 12)}`;
}
