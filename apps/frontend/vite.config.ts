import { fileURLToPath, URL } from "node:url";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import electron from "vite-plugin-electron/simple";
import { boardFrameContentSecurityPolicy, contentSecurityPolicy } from "./src/security/csp";

const PROTO_PATH = fileURLToPath(
  new URL("../../packages/shared/network/game.proto", import.meta.url),
);

/**
 * ビルドした index.html と board-frame.html（拡張機能の盤面の iframe）に Content Security Policy の <meta> を入れる
 * （src/security/csp.ts）。開発サーバー（vite）には入れない（HMR のインラインのスクリプト・eval を止めないように）。
 * Electron のパッケージ版も同じビルドなので同じ CSP になる
 */
function cspPlugin(apiBaseUrl: string, localServer: boolean): Plugin {
  return {
    name: "uge-csp",
    apply: "build",
    transformIndexHtml(html, ctx) {
      const content = ctx.filename.endsWith("board-frame.html")
        ? boardFrameContentSecurityPolicy(apiBaseUrl, { localServer })
        : contentSecurityPolicy(apiBaseUrl, { localServer });
      return {
        html,
        tags: [
          {
            tag: "meta",
            attrs: { "http-equiv": "Content-Security-Policy", content },
            injectTo: "head-prepend",
          },
        ],
      };
    },
  };
}

const GUEST_RUNTIME_ENTRY = fileURLToPath(
  new URL("../../packages/extension-sandbox/guest/runtime.ts", import.meta.url),
);
const GUEST_RUNTIME_ID = "virtual:uge-guest-runtime";

/**
 * 拡張機能のサンドボックス（src/extensionBundles/browserSandbox.ts）の中で最初に評価するコード（SDK・zod と guest/runtime.ts）を
 * 1 本の IIFE にまとめて、文字列のモジュールにする。サーバー（@engine/extension-sandbox/guestRuntime）と同じ `bun build` の指定
 */
function guestRuntimePlugin(): Plugin {
  return {
    name: "uge-guest-runtime",
    resolveId: (id) => (id === GUEST_RUNTIME_ID ? `\0${GUEST_RUNTIME_ID}` : null),
    load(id) {
      if (id !== `\0${GUEST_RUNTIME_ID}`) return null;
      const code = execFileSync(
        "bun",
        ["build", GUEST_RUNTIME_ENTRY, "--format", "iife", "--target", "browser", "--minify"],
        { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: "1" } },
      );
      return `export default ${JSON.stringify(code)};`;
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // API のサーバー（src/config.ts の API_BASE_URL と同じ値・同じ既定）
  const apiBaseUrl =
    process.env.VITE_API_BASE_URL ||
    loadEnv(mode, process.cwd(), "VITE_").VITE_API_BASE_URL ||
    "http://127.0.0.1:3000";
  // 環境変数などでElectronモードかどうかを判定
  const isElectron = process.env.BUILD_TARGET === "electron";
  return {
    // vite-plugin-electron は未指定だと "./" にするが、Electron も app://bundle/ のルートから配るので絶対パスにする
    // （相対だと /game/<type>/<id> のような深いルートで assets/ を読めない）
    base: "/",
    // 拡張機能の盤面の iframe（board-frame.html）は別オリジン扱い（sandbox）なので、そこから読むスクリプトは CORS の要求になる
    // （Origin: null）。開発サーバー・プレビューも本番の静的ファイル（public/_headers）と同じく許す
    server: { cors: true },
    preview: { cors: true },
    build: {
      rollupOptions: {
        input: {
          main: fileURLToPath(new URL("./index.html", import.meta.url)),
          boardFrame: fileURLToPath(new URL("./board-frame.html", import.meta.url)),
        },
      },
    },
    resolve: {
      // `@/` → src/（tsconfig.app.json の paths と揃える。vitest.config.ts にも同じ設定がある）
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
      // @engine/sdk/ui・@engine/sdk/react（packages/sdk）と拡張機能が同じ Vue・React の実体を使うように
      // （リアクティビティ・フックの状態が別インスタンスに分かれない）
      dedupe: ["vue", "react", "react-dom"],
    },
    plugins: [
      vue(),
      guestRuntimePlugin(),
      // Electron はオフラインモードの手元のサーバー（electron/offlineServer.ts）にもつなぐ
      cspPlugin(apiBaseUrl, isElectron),
      // Electronモードの時だけプラグインを有効化
      isElectron &&
        electron({
          main: {
            // Mainプロセスのエントリーポイント
            entry: "electron/main.ts",
            vite: {
              build: {
                rollupOptions: {
                  // CommonJS のパッケージは main（ESM）にまとめると中の require("os") などが動かないので、
                  // node_modules から読む（package.json の dependencies なので electron-builder が同梱する）
                  external: ["@grpc/grpc-js", "@grpc/proto-loader", "bonjour-service"],
                },
              },
              // オフラインモードで信頼する、拡張機能に署名した鍵（アプリに組み込む。electron/main.ts）。
              // 公式の拡張機能に署名する鍵の公開鍵をビルド時に UGE_BUILTIN_TRUSTED_KEYS で渡す
              define: {
                "process.env.UGE_BUILTIN_TRUSTED_KEYS": JSON.stringify(
                  process.env.UGE_BUILTIN_TRUSTED_KEYS ?? "",
                ),
              },
              // GrpcNetworkClient が実行時に読む proto をバンドルの隣に置く（パッケージ版の app.asar に入る）
              plugins: [
                {
                  name: "copy-game-proto",
                  writeBundle(options) {
                    const outDir = options.dir ?? "dist-electron";
                    mkdirSync(outDir, { recursive: true });
                    copyFileSync(PROTO_PATH, path.join(outDir, "game.proto"));
                  },
                },
              ],
            },
          },
          preload: {
            // Preloadスクリプトのエントリーポイント
            input: "electron/preload.ts",
          },
          // RendererプロセスのNode.js統合機能など（基本はデフォルトでOK）
          renderer: {},
        }),
    ],
  };
});
