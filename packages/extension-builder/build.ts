// packages/extension-builder/build.ts
//
// 拡張機能のパッケージ（extensions/<name>/。package.json と index.ts）を、ホストが実行時に読み込めるバンドルにする。
//
//   <outDir>/manifest.json   ExtensionManifest（@engine/sdk/extension/bundle）
//   <outDir>/index.js        ブラウザ向けのエントリ（AnyGameExtension[] を default export）。SDK・Vue・React・three なども含む
//   <outDir>/chunks/*.js     盤面・効果音などの遅延チャンク
//   <outDir>/*.css           画面のスタイル
//   <outDir>/assets/*        画面が import したファイル（3D モデル・画像・音源など）
//   <outDir>/server/         サーバー向けのビルド（Node 向けに解決。盤面は空）
//
// Vite（lib モード）でビルドする。ブラウザ向けは何も共有しない（形式 2）: ホストは盤面の iframe の中でだけ読み込み、
// そこには渡すものが無い。サーバー向けは共有モジュール（SDK・zod）の import をホストの窓口から受け取る形に書き換える
// （rewriteSharedImports）。サーバー向けが import した画像・音源は、ブラウザ向けのビルドのファイルを指す URL にする
// （ホストのページはサーバー向けのエントリをサンドボックスで読み、アイコン・効果音をそこから取る）。
// 最後にサーバー向けのエントリをバックエンドと同じ条件（Vue を提供しない）で読み込んで、中身を manifest に書く。
// サーバーで読めない（エントリから Vue を直接 import している等）ならビルドの時点で失敗する。
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import {
  ASSET_BASE_GLOBAL,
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

/** サーバー向けのビルドの置き場所（バンドルのルートからの相対） */
const SERVER_DIR = "server";

/** 共有モジュールの import を書き換えるプラグイン */
function sharedImportsPlugin(): Plugin {
  return {
    name: "uge-shared-imports",
    async renderChunk(code, chunk) {
      const { code: rewritten } = await rewriteSharedImports(code, chunk.fileName);
      return { code: rewritten, map: null };
    },
  };
}

/**
 * React の盤面（.tsx / .jsx）の JSX の変換。いつも本番用のランタイム（react/jsx-runtime。ホストが渡す共有モジュール）にする。
 * Vite の既定は NODE_ENV で開発用（react/jsx-dev-runtime）に変わり、それは共有モジュールに無いのでバンドルに入ってしまう
 */
const REACT_JSX = { runtime: "automatic", importSource: "react", development: false } as const;

/** 盤面のファイル（サーバー向けのビルドで空にするもの）: Vue の SFC と、React の盤面（.tsx / .jsx） */
const BOARD_FILE = /\.(vue|tsx|jsx)$/;

/**
 * サーバー向けのビルドでは盤面（.vue / .tsx / .jsx）を空のモジュールにする。サーバーは画面を出さないので、
 * Vue の SSR 用コード（vue/server-renderer）・React・three などを引き込まないようにする
 * （サーバーは React を渡さないので、JSX はルールに書かず盤面のファイルだけに書く）
 */
function stubBoardPlugin(): Plugin {
  return {
    name: "uge-stub-board-files",
    enforce: "pre",
    load(id) {
      return BOARD_FILE.test(id.split("?")[0]!) ? "export default {};" : null;
    },
  };
}

/** 画面のライブラリ。ブラウザ向けのビルドに含める。作者のプロジェクトに無ければ含めずに残す（使ったときに iframe の中で失敗する） */
const UI_LIBRARIES = [
  "vue",
  "vue-i18n",
  "vuetify",
  "three",
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
];

/** ホストの実装（バンドルに入れてはいけないもの） */
const HOST_ONLY = /^@engine\/(shared|backend|extension-host|extension-builder)(\/|$)/;

/** ブラウザ向けのビルドがホストの実装を引き込まないようにする（SDK とライブラリだけを含める） */
function hostOnlyGuardPlugin(): Plugin {
  return {
    name: "uge-host-only-guard",
    enforce: "pre",
    resolveId(source, importer) {
      if (!HOST_ONLY.test(source)) return null;
      throw new Error(
        `"${source}" is part of the host and cannot be bundled into an extension` +
          (importer ? ` (imported from ${importer})` : ""),
      );
    },
  };
}

/** Vite がファイルとして扱う画像・音源・フォントなど（サーバー向けのビルドでブラウザ向けのファイルを指す URL にするもの） */
const ASSET_FILE =
  /\.(png|jpe?g|jfif|pjpeg|pjp|gif|svg|ico|webp|avif|cur|jxl|mp4|webm|ogg|mp3|wav|flac|aac|opus|mov|m4a|vtt|woff2?|eot|ttf|otf|glb|gltf|bin|hdr|ktx2)$/i;

/** ブラウザ向けのビルドが出したファイル（元のファイルの絶対パス → バンドルの中のパス）を集める */
function collectAssetsPlugin(root: string, assets: Map<string, string>): Plugin {
  return {
    name: "uge-collect-assets",
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== "asset") continue;
        for (const original of output.originalFileNames ?? []) {
          assets.set(isAbsolute(original) ? original : resolve(root, original), output.fileName);
        }
      }
    },
  };
}

/**
 * サーバー向けのビルドで、画像・音源などの import をブラウザ向けのビルドのファイルの URL にする:
 * `globalThis.__UGE_ASSET_BASE__ + "assets/icon-xxxx.png"`。ホストのページはバンドルの URL を置いてからサンドボックスで読む。
 * サーバーは置かないので空文字（サーバーは画面を出さないので使わない）。ブラウザ向けに出ていないもの（`?inline` など）は data URI
 */
function serverAssetUrlsPlugin(assets: ReadonlyMap<string, string>): Plugin {
  const base = `(globalThis.${ASSET_BASE_GLOBAL} ?? "")`;
  return {
    name: "uge-server-asset-urls",
    enforce: "pre",
    async load(id) {
      const [file, query = ""] = id.split("?") as [string, string?];
      const params = new URLSearchParams(query);
      if (params.has("raw") || params.has("worker") || params.has("sharedworker")) return null;
      if (!ASSET_FILE.test(file) && !params.has("url")) return null;
      const built = assets.get(file);
      if (built && !params.has("inline")) {
        return `export default ${base} + ${JSON.stringify(built)};`;
      }
      const bytes = await readFile(file);
      const mime = MIME[extname(file).slice(1).toLowerCase()] ?? "application/octet-stream";
      return `export default ${JSON.stringify(`data:${mime};base64,${bytes.toString("base64")}`)};`;
    },
  };
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "video/webm",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
};

/**
 * 画面のライブラリが作者のプロジェクトに無ければ、含めずに残す（使ったときに iframe の中で import が失敗する。
 * React だけの盤面のプロジェクトに Vue が無くても、SDK の Vue 用のコードを使わなければ困らない）
 */
function optionalLibrariesPlugin(): Plugin {
  return {
    name: "uge-optional-ui-libraries",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!UI_LIBRARIES.includes(source)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved ?? { id: source, external: true };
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

  // サーバー向け: SDK とエンジン・ホストの実装は外に出す。共有モジュールでないもの（SDK の非公開のファイル・エンジン実装など）は
  // rewriteSharedImports がエラーにする（バンドルに SDK の複製やホストの実装を入れないため）。
  // 他の拡張機能（@engine/ext-*）は普通のライブラリとしてバンドルに含める
  const isExternal = (source: string) =>
    HOST_ONLY.test(source) ||
    /^@engine\/sdk(\/|$)/.test(source) ||
    source === SDK_PACKAGE_NAME ||
    source.startsWith(`${SDK_PACKAGE_NAME}/`);
  const external = (source: string) =>
    isExternal(source) || UI_LIBRARIES.includes(source) || source === "zod";
  const output = {
    entryFileNames: "index.js",
    chunkFileNames: "chunks/[name]-[hash].js",
    // 画面のスタイルは index.css のまま、モデル・画像・音源などは assets/ に
    assetFileNames: (asset: { names: string[] }) =>
      asset.names.some((n) => n.endsWith(".css"))
        ? "[name][extname]"
        : "assets/[name]-[hash][extname]",
  };

  // ブラウザ向け: すべてを含める（SDK・Vue・React・three・zod も。形式 2）。盤面・効果音は遅延チャンク、CSS はまとめて 1 つ
  // （盤面の iframe が画面を出す前に読み込む）。作者のプロジェクトに無い画面のライブラリは含めずに残す（optionalLibrariesPlugin）
  const browserAssets = new Map<string, string>();
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    // アセットの URL をチャンクからの相対（import.meta.url 基準）にする。バンドルはホストの
    // /extensions/files/<dir>/ などから配られ、置き場所はビルドの時点では決まらないため
    base: "./",
    plugins: [
      hostOnlyGuardPlugin(),
      optionalLibrariesPlugin(),
      vue(),
      collectAssetsPlugin(root, browserAssets),
    ],
    oxc: { jsx: REACT_JSX },
    // lib モードは process.env.NODE_ENV を置き換えないので、含めたライブラリ（Vue・React）の本番用の分岐にする
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      __VUE_OPTIONS_API__: "true",
      __VUE_PROD_DEVTOOLS__: "false",
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
      __VUE_I18N_FULL_INSTALL__: "true",
      __VUE_I18N_LEGACY_API__: "false",
      __INTLIFY_PROD_DEVTOOLS__: "false",
    },
    // SDK と作者のコードが同じ Vue・React を使うように（2 つ入るとリアクティビティ・フックが壊れる）
    resolve: { dedupe: ["vue", "vue-i18n", "react", "react-dom", "three"] },
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      cssCodeSplit: false,
      // 画像・音源はいつもファイルにする（サーバー向けのビルドが同じファイルを指せるように）
      assetsInlineLimit: 0,
      target: "es2022",
      lib: { entry: join(root, entry), formats: ["es"], fileName: "index" },
      rollupOptions: { output },
    },
  });

  // サーバー向け: ルールはサーバーが正本として動かすので、Node 向けに解決したものを別に作る
  // （ブラウザ向けのビルドでは Node の組み込み（assert など）が空のモジュールに置き換わり、黙って挙動が変わるため）。
  // ホストはこれをサンドボックスで動かすので、Node の組み込みが残っていたら（rewriteSharedImports が）ビルドを失敗させる
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    plugins: [stubBoardPlugin(), serverAssetUrlsPlugin(browserAssets), sharedImportsPlugin()],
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
