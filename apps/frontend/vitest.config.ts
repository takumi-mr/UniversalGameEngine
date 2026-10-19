import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";

// フロントエンドの単体テスト（vitest）。
// vite.config.ts とは分けてあり、Electron プラグインは読み込まない。
// ルートの `bun test` はここを走らせない（bun:test と衝突するため、
// package.json の "test" スクリプトで packages/ と apps/backend に限定している）。
export default defineConfig({
  resolve: {
    // `@/` → src/（vite.config.ts と同じ）
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
    // vite.config.ts と同じ（@engine/sdk/ui・@engine/sdk/react と拡張機能が同じ Vue・React の実体を使う）
    dedupe: ["vue", "react", "react-dom"],
  },
  plugins: [vue()],
  test: {
    environment: "jsdom",
    globals: true,
    // 拡張機能（extensions/*）の画面のテストは bun:test と分けるため *.vitest.ts にしてある
    include: ["src/**/*.test.ts", "electron/**/*.test.ts", "../../extensions/**/*.vitest.ts"],
    server: {
      deps: {
        inline: ["vuetify"],
      },
    },
  },
});
