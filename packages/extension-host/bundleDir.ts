// packages/extension-host/bundleDir.ts
//
// ディスク上のビルド済みの拡張機能（バンドル）を読み込んでレジストリに登録する（サーバー向け。Node / Bun の fs を使う）。
// ゲームサーバー（apps/backend）・AI ワーカー・学習サーバー（apps/rl-server）・インストール時の適合性テストが使う。
// ストア（管理画面からのインストール）には触らない。
//
// バンドルのコードはホストのプロセスで import せず、サンドボックス（@engine/extension-sandbox。QuickJS）の中で動かす
// （ファイル・ネットワーク・環境変数に触れさせず、1 回の呼び出しの時間とメモリに上限をかける）。
// 組み込みのゲーム（installed.ts）はリポジトリで見てからホストと一緒に配るコードなので、サンドボックスに入れない。
// 例外として、運用者が自分で置いたバンドルだけを読む学習サーバー（RL_TRUST_EXTENSIONS）は trusted でネイティブに読める（速さのため）。
// 読み込む前に、サーバー向けのファイルが manifest.files のハッシュと一致することを確かめる（置いた後の書き換えを読まない）。
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseExtensionManifest, type ExtensionManifest } from "@engine/sdk/extension/bundle";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { registerExtensions } from "@engine/extension-host";
import { loadExtensionBundle } from "@engine/sdk/extension/loader";
import { ExtensionSandbox, sandboxLimitsFromEnv } from "@engine/extension-sandbox/sandbox";
import { coreSharedModules, installSharedModules } from "@engine/extension-host/sharedModules";

export interface ReadBundleOptions {
  /**
   * バンドルを信頼して、サンドボックスに入れずにこのプロセスで import する（ファイル・環境変数・ネットワークに触れられ、
   * 時間・メモリの上限も無い）。ネイティブと同じ速さで動く。運用者が自分で置いたバンドルだけを読む学習サーバー
   * （RL_TRUST_EXTENSIONS）のためのもので、ゲームサーバーでは使わない。ハッシュの確認は同じく行う
   */
  trusted?: boolean;
}

export interface LoadedBundleDir {
  /** 配信 URL のキー（EXTENSIONS_DIR ならディレクトリ名） */
  dirName: string;
  /** バンドルのディレクトリ（絶対パス） */
  root: string;
  manifest: ExtensionManifest;
  extensions: AnyGameExtension[];
}

export type RegisterExtensions = (extensions: readonly AnyGameExtension[]) => void;

/** サーバー向けのエントリが読めるファイル（エントリと同じディレクトリの下。builder の server/）を、ハッシュを確かめて読む */
async function readServerFiles(
  root: string,
  manifest: ExtensionManifest,
): Promise<Map<string, string>> {
  const slash = manifest.serverEntry.lastIndexOf("/");
  const prefix = slash < 0 ? "" : manifest.serverEntry.slice(0, slash + 1);
  const paths = Object.keys(manifest.files).filter(
    (p) => p.startsWith(prefix) && (p.endsWith(".js") || p.endsWith(".mjs")),
  );
  if (!paths.includes(manifest.serverEntry)) {
    throw new Error(`[extension] ${manifest.id}: ${manifest.serverEntry} is not in manifest.files`);
  }
  const files = new Map<string, string>();
  for (const path of paths) {
    const data = await readFile(join(root, path));
    if (createHash("sha256").update(data).digest("hex") !== manifest.files[path]) {
      throw new Error(
        `[extension] ${manifest.id}: ${path} does not match its SHA-256 in the manifest`,
      );
    }
    files.set(path, data.toString("utf8"));
  }
  return files;
}

/** root のバンドル（manifest.json + サーバー向けのエントリ）をサンドボックスで読み込む（trusted ならネイティブ）。登録はしない */
export async function readBundleAt(
  root: string,
  options: ReadBundleOptions = {},
): Promise<{ manifest: ExtensionManifest; extensions: AnyGameExtension[] }> {
  const manifestJson: unknown = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
  const manifest = parseExtensionManifest(manifestJson);
  if (options.trusted) {
    await readServerFiles(root, manifest);
    installSharedModules(coreSharedModules);
    return loadExtensionBundle<AnyGameExtension>({
      manifest: manifestJson,
      target: "server",
      importEntry: (path) => import(pathToFileURL(join(root, path)).href),
    });
  }
  const sandbox = await ExtensionSandbox.create({
    name: `${manifest.id}@${manifest.version}`,
    files: await readServerFiles(root, manifest),
    limits: sandboxLimitsFromEnv(),
  });
  try {
    return await loadExtensionBundle<AnyGameExtension>({
      manifest: manifestJson,
      target: "server",
      importEntry: (path) => sandbox.importEntry(path),
    });
  } catch (err) {
    sandbox.dispose();
    throw err;
  }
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
  options: ReadBundleOptions = {},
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
      const { manifest, extensions } = await readBundleAt(root, options);
      register(extensions);
      loaded.push({ dirName, root, manifest, extensions });
      const games = manifest.games.map((g) => `${g.type}@${g.version}`).join(", ");
      const how = options.trusted ? " natively (trusted, no sandbox)" : "";
      console.log(`🧩 Extension ${manifest.id}@${manifest.version} loaded${how} (${games})`);
    } catch (err) {
      console.error(`[extensions] ${dirName}: failed to load:`, err);
    }
  }
  return loaded;
}
