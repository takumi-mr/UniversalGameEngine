// packages/extension-builder/playground/build.ts
//
// プレイグラウンド（uge-ext dev が配る静的ページ）をビルドする。公開版のビルダーは scripts/build.ts が
// dist/playground/ に作って同梱する。ワークスペースの中で uge-ext dev を動かすときは、無ければここで作る。
import { readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import vue from "@vitejs/plugin-vue";

/** プレイグラウンドのソース（このファイルのあるディレクトリ） */
export const PLAYGROUND_SOURCE = dirname(fileURLToPath(import.meta.url));

export async function buildPlayground(outDir: string): Promise<void> {
  await build({
    root: PLAYGROUND_SOURCE,
    base: "/",
    configFile: false,
    // 共有モジュールの窓口が静的にも読むモジュールを動的に import している、という警告は意図どおりなので出さない
    logLevel: "error",
    plugins: [vue()],
    // エンジンは開発時（NODE_ENV が production でない）に状態を凍結して、reduce の書き換えを見つける
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    build: { outDir, emptyOutDir: true, chunkSizeWarningLimit: 10_000 },
  });
}

/** ソースのうち、いちばん新しいファイルの更新時刻（ワークスペースで作り直すかの判断に使う） */
export async function newestSourceMtime(): Promise<number> {
  const entries = await readdir(PLAYGROUND_SOURCE, { withFileTypes: true, recursive: true });
  let newest = 0;
  for (const e of entries) {
    if (!e.isFile()) continue;
    const info = await stat(join(e.parentPath, e.name));
    newest = Math.max(newest, info.mtimeMs);
  }
  return newest;
}
