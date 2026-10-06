// packages/extension-builder/build.ts
//
// 拡張機能のパッケージ（extensions/<name>/。package.json と index.ts）を、ホストが実行時に読み込めるバンドルにする。
//
//   <outDir>/manifest.json   ExtensionManifest（@engine/sdk/extension/bundle）
//   <outDir>/index.js        ブラウザ向けのエントリ（AnyGameExtension[] を default export）
//   <outDir>/chunks/*.js     盤面・効果音などの遅延チャンク
//   <outDir>/*.css           画面のスタイル
//   <outDir>/assets/*        画面が `?url&no-inline` で import したファイル（3D モデル・画像・音源など）
//   <outDir>/server/         サーバー向けのビルド（Node 向けに解決。盤面は空）
//
// Vite（lib モード）でビルドし、共有モジュール（SDK・Vue など）の import をホストの窓口から受け取る形に書き換える
// （rewriteSharedImports）。最後にサーバー向けのエントリをバックエンドと同じ条件（Vue を提供しない）で読み込んで、
// 中身を manifest に書く。サーバーで読めない（エントリから Vue を直接 import している等）ならビルドの時点で失敗する。
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import {
  BUNDLE_FORMAT,
  SDK_PACKAGE_NAME,
  type ExtensionManifest,
} from "@engine/sdk/extension/bundle";
import { extensionsFromEntry } from "@engine/sdk/extension/loader";
import { installSharedModules } from "@engine/sdk/extension/sharedModules";
import { rewriteSharedImports } from "@engine/extension-builder/rewriteSharedImports";
import { builderSharedModules } from "@engine/extension-builder/sharedModules";
import { resolveSdkVersion } from "@engine/extension-builder/sdkVersion";

export interface BuildExtensionOptions {
  /** 拡張機能のパッケージのディレクトリ（package.json がある場所） */
  root: string;
  /** 出力先。既定は <root>/dist。中身は消してから書く */
  outDir?: string;
}

export interface BuildExtensionResult {
  outDir: string;
  manifest: ExtensionManifest;
}

interface PackageJson {
  name?: string;
  version?: string;
  main?: string;
}

type BundleTarget = "browser" | "server";

/** サーバー向けのビルドの置き場所（バンドルのルートからの相対） */
const SERVER_DIR = "server";

/** 共有モジュールの import を書き換えるプラグイン */
function sharedImportsPlugin(target: BundleTarget): Plugin {
  return {
    name: "uge-shared-imports",
    async renderChunk(code, chunk) {
      const { code: rewritten } = await rewriteSharedImports(code, chunk.fileName, {
        allowNodeBuiltins: target === "server",
      });
      return { code: rewritten, map: null };
    },
  };
}

/**
 * サーバー向けのビルドでは盤面（.vue）を空のモジュールにする。サーバーは画面を出さないので、
 * Vue の SSR 用コード（vue/server-renderer）や three などを引き込まないようにする
 */
function stubVuePlugin(): Plugin {
  return {
    name: "uge-stub-vue-sfc",
    enforce: "pre",
    load(id) {
      return id.split("?")[0]!.endsWith(".vue") ? "export default {};" : null;
    },
  };
}

/**
 * ファイルの import 用の URL。同じプロセスで同じ場所に何度もビルドする（uge-ext check・テスト）と
 * 前の中身がモジュールのキャッシュから返るので、毎回違うクエリを付ける
 */
let importCounter = 0;
export function freshFileUrl(path: string): string {
  return `${pathToFileURL(path).href}?t=${Date.now()}-${importCounter++}`;
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join("/"))
    .sort();
}

export async function buildExtension(
  options: BuildExtensionOptions,
): Promise<BuildExtensionResult> {
  const root = resolve(options.root);
  const outDir = resolve(options.outDir ?? join(root, "dist"));
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as PackageJson;
  if (!pkg.name || !pkg.version) {
    throw new Error(`${root}/package.json must have "name" and "version"`);
  }
  const id = pkg.name;
  const entry = pkg.main ?? "index.ts";
  // どの SDK で書かれたか（作者のプロジェクトの SDK。このビルダーで確かめられない新しい SDK なら断る）
  const sdkVersion = await resolveSdkVersion(root);

  // SDK とエンジン・ホストの実装は外に出す。共有モジュールでないもの（SDK の非公開のファイル・エンジン実装など）は
  // rewriteSharedImports がエラーにする（バンドルに SDK の複製やホストの実装を入れないため）。
  // 他の拡張機能（@engine/ext-*）は普通のライブラリとしてバンドルに含める
  const isExternal = (source: string) =>
    /^@engine\/(sdk|shared|backend|extension-host|extension-builder)(\/|$)/.test(source) ||
    source === SDK_PACKAGE_NAME ||
    source.startsWith(`${SDK_PACKAGE_NAME}/`);
  const isSharedLibrary = (source: string) =>
    ["vue", "vue-i18n", "vuetify", "three", "zod"].includes(source);

  const external = (source: string) => isExternal(source) || isSharedLibrary(source);
  const output = {
    entryFileNames: "index.js",
    chunkFileNames: "chunks/[name]-[hash].js",
    // 画面のスタイルは index.css のまま、モデル・画像・音源などは assets/ に（`?url&no-inline` で import したもの）
    assetFileNames: (asset: { names: string[] }) =>
      asset.names.some((n) => n.endsWith(".css"))
        ? "[name][extname]"
        : "assets/[name]-[hash][extname]",
  };

  // ブラウザ向け: 盤面・効果音は遅延チャンク、CSS はまとめて 1 つ（ホストが画面を出す前に読み込む）
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    // アセットの URL をチャンクからの相対（import.meta.url 基準）にする。バンドルはホストの
    // /extensions/files/<dir>/ などから配られ、置き場所はビルドの時点では決まらないため
    base: "./",
    plugins: [vue(), sharedImportsPlugin("browser")],
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      cssCodeSplit: false,
      target: "es2022",
      lib: { entry: join(root, entry), formats: ["es"], fileName: "index" },
      rollupOptions: { external, output },
    },
  });

  // サーバー向け: ルールはサーバーが正本として動かすので、Node 向けに解決したものを別に作る
  // （ブラウザ向けのビルドでは Node の組み込み（assert など）が空のモジュールに置き換わり、黙って挙動が変わるため）
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    plugins: [stubVuePlugin(), sharedImportsPlugin("server")],
    ssr: { noExternal: true, target: "node" },
    build: {
      outDir: join(outDir, SERVER_DIR),
      emptyOutDir: true,
      minify: false,
      target: "es2022",
      ssr: join(root, entry),
      rollupOptions: { external, output },
    },
  });

  // サーバー向けのエントリをバックエンドと同じ条件（Vue を提供しない）で読み込み、ゲームの一覧を取る
  installSharedModules(builderSharedModules);
  const entryFile = "index.js";
  const serverEntryFile = `${SERVER_DIR}/index.js`;
  const mod: unknown = await import(freshFileUrl(join(outDir, serverEntryFile)));
  const files = await listFiles(outDir);
  const hashes: Record<string, string> = {};
  for (const file of files) {
    hashes[file] = createHash("sha256")
      .update(await readFile(join(outDir, file)))
      .digest("hex");
  }
  const extensions = extensionsFromEntry(mod, id);
  const manifest: ExtensionManifest = {
    format: BUNDLE_FORMAT,
    id,
    version: pkg.version,
    sdk: sdkVersion,
    entry: entryFile,
    serverEntry: serverEntryFile,
    styles: files.filter((f) => f.endsWith(".css")),
    games: extensions.map((g) => ({ type: g.type, version: g.version, name: g.name })),
    files: hashes,
  };
  await writeFile(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { outDir, manifest };
}
