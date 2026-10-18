// apps/backend/scripts/buildSidecar.ts
// ゲームサーバーを 1 つの実行ファイル（Bun の standalone executable）にまとめる。
// オフラインモード: デスクトップ版（Electron）がこれを子プロセスとして起動し、
// Redis / MongoDB なし（IN_MEMORY_STORE）で手元のサーバーとして使う。
//
//   bun apps/backend/scripts/buildSidecar.ts [--outfile <path>] [--target <bun-target>]
//
// 既定の出力は apps/frontend/sidecar/uge-server(.exe)（electron-builder が extraResources で同梱する）。
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import type { BunPlugin } from "bun";
import { guestRuntimeBuildCommand, runBuildCommand } from "@engine/extension-sandbox/guestRuntime";

const BACKEND_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(BACKEND_DIR, "../..");

const { values } = parseArgs({
  options: {
    outfile: { type: "string" },
    target: { type: "string" },
  },
});

const exe = process.platform === "win32" ? ".exe" : "";
const outfile = resolve(
  values.outfile ?? join(REPO_ROOT, "apps/frontend/sidecar", `uge-server${exe}`),
);

/**
 * 画面にしか要らない import（盤面の .vue・効果音や画像の `?url`・アセット）を空のモジュールにする。
 * 拡張機能の index.ts は `ui.board` / `ui.sound` を遅延 import で持っていて、サーバーは呼ばないが
 * バンドラは解決しようとするため（拡張機能のビルダーのサーバー向けビルドの stubVuePlugin と同じ考え）
 */
const UI_ONLY = /\.(vue|png|jpe?g|gif|svg|webp|glb|gltf|ogg|mp3|wav|css)(\?.*)?$|\?url/;
const stubUiPlugin: BunPlugin = {
  name: "uge-stub-ui",
  setup(build) {
    build.onResolve({ filter: UI_ONLY }, (args) => ({ path: args.path, namespace: "uge-stub" }));
    build.onLoad({ filter: /.*/, namespace: "uge-stub" }, () => ({
      contents: "export default {};",
      loader: "js",
    }));
  },
};

// 拡張機能のサンドボックス（packages/extension-sandbox）が実行時にファイルから読むもの（QuickJS の WASM と、
// bun build でまとめるゲスト側のコード）は、実行ファイルの中では読めないので、ここで作って埋め込む
const SANDBOX_DIR = join(REPO_ROOT, "packages/extension-sandbox");
const quickJsWasm = readFileSync(
  Bun.resolveSync("@jitl/quickjs-wasmfile-release-sync/wasm", SANDBOX_DIR),
).toString("base64");
const guestRuntime = await runBuildCommand(guestRuntimeBuildCommand(), 120_000);

const result = await Bun.build({
  // Worker のエントリも同梱する（WorkerAIPlayer・拡張機能のインストール時の適合性テスト）
  entrypoints: [
    join(BACKEND_DIR, "server.ts"),
    join(BACKEND_DIR, "ai/ai-worker.ts"),
    join(BACKEND_DIR, "extensions/conformance-worker.ts"),
  ],
  compile: {
    outfile,
    ...(values.target ? { target: values.target as Bun.Build.CompileTarget } : {}),
  },
  // エントリを実行ファイルの中で同じ階層に置く（Worker を "./ai-worker.ts" などで指せるように）
  naming: "[name].[ext]",
  plugins: [stubUiPlugin],
  // 名前は縮めない（エラーのスタックトレースを読めるように。中身を隠す目的のものではない）
  minify: { whitespace: true, syntax: true, identifiers: false },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    // WorkerAIPlayer が同梱した Worker を "./ai-worker.ts"（実行ファイルの中のエントリの名前）で起動する
    "process.env.UGE_STANDALONE_BUILD": JSON.stringify("1"),
    "process.env.UGE_SANDBOX_WASM_BASE64": JSON.stringify(quickJsWasm),
    "process.env.UGE_SANDBOX_GUEST_RUNTIME": JSON.stringify(guestRuntime),
  },
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
console.log(`✅ sidecar: ${outfile}`);
