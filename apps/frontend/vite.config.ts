import { fileURLToPath, URL } from "node:url";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import electron from "vite-plugin-electron/simple";

const PROTO_PATH = fileURLToPath(
  new URL("../../packages/shared/network/game.proto", import.meta.url),
);

// https://vite.dev/config/
export default defineConfig(() => {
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
      // @engine/sdk/ui（packages/sdk）と拡張機能が同じ Vue の実体を使うように（リアクティビティが別インスタンスに分かれない）
      dedupe: ["vue"],
    },
    plugins: [
      vue(), // Electronモードの時だけプラグインを有効化
      isElectron &&
        electron({
          main: {
            // Mainプロセスのエントリーポイント
            entry: "electron/main.ts",
            vite: {
              build: {
                rollupOptions: {
                  external: ["@grpc/grpc-js", "@grpc/proto-loader"],
                },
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
