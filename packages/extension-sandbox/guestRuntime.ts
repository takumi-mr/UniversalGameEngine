// packages/extension-sandbox/guestRuntime.ts
//
// サンドボックスの中で最初に評価するコード（guest/runtime.ts と、そこから import する SDK・zod）を 1 本のスクリプトにする。
// プロセス（Worker）ごとに 1 回だけまとめ、文字列をサンドボックスごとに使い回す。
//
// まとめるのは別のプロセスの `bun build`。同じプロセスの Bun.build は、Bun.build を使った Worker（インストール時の
// 適合性テスト）が終わった後に呼ぶと "Unexpected reading file" で失敗する（Bun 1.3 の不具合）ため。
import { join } from "node:path";

const ENTRY = join(import.meta.dir, "guest", "runtime.ts");

let built: Promise<string> | null = null;

async function build(): Promise<string> {
  const proc = Bun.spawn(
    [process.execPath, "build", ENTRY, "--format", "iife", "--target", "browser", "--minify"],
    { stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } },
  );
  const [code, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0 || code.length === 0) {
    throw new Error(
      `[sandbox] The guest runtime could not be built (exit ${exitCode}):\n${stderr}`,
    );
  }
  return code;
}

/** サンドボックスの中で最初に評価するスクリプト */
export function loadGuestRuntime(): Promise<string> {
  built ??= build().catch((err: unknown) => {
    built = null;
    throw err;
  });
  return built;
}
