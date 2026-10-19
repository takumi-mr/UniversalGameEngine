import { fileURLToPath, URL } from "node:url";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import electron from "vite-plugin-electron/simple";
import { contentSecurityPolicy } from "./src/security/csp";

const PROTO_PATH = fileURLToPath(
  new URL("../../packages/shared/network/game.proto", import.meta.url),
);

/**
 * ビルドした index.html に Content Security Policy の <meta> を入れる（src/security/csp.ts）。
 * 開発サーバー（vite）には入れない（HMR のインラインのスクリプト・eval を止めないように）。
 * Electron のパッケージ版も同じビルドなので同じ CSP になる
 */
function cspPlugin(apiBaseUrl: string, localServer: boolean): Plugin {
  return {
    name: "uge-csp",
    apply: "build",
    transformIndexHtml(html) {
      return {
        html,
        tags: [
          {
            tag: "meta",
            attrs: {
              "http-equiv": "Content-Security-Policy",
              content: contentSecurityPolicy(apiBaseUrl, { localServer }),
            },
            injectTo: "head-prepend",
          },
        ],
      };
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
