// packages/extension-sandbox/guestRuntime.ts
//
// サンドボックスの中で最初に評価するコード（guest/runtime.ts と、そこから import する SDK・zod）を 1 本のスクリプトにする。
// プロセス（Worker）ごとに 1 回だけまとめ、文字列をサンドボックスごとに使い回す。
//
// まとめるのは別のプロセスの `bun build`。同じプロセスの Bun.build は、Bun.build を使った Worker（インストール時の
// 適合性テスト）が終わった後に呼ぶと "Unexpected reading file" で失敗する（Bun 1.3 の不具合）ため。
// 別のプロセスが終わらないと、拡張機能の読み込み（管理画面からのインストール・起動時の読み込み）が止まったままになるので、
// 時間の上限（EXTENSION_SANDBOX_BUILD_TIMEOUT_MS、既定 60 秒）を過ぎたら止めて失敗にする（次に読み込むときに作り直す）。
import { join } from "node:path";

const ENTRY = join(import.meta.dir, "guest", "runtime.ts");

/** `bun build` の時間の上限の既定（ms） */
export const DEFAULT_GUEST_BUILD_TIMEOUT_MS = 60_000;

const buildTimeoutMs = (): number => {
  const n = Number(process.env.EXTENSION_SANDBOX_BUILD_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_GUEST_BUILD_TIMEOUT_MS;
};

let built: Promise<string> | null = null;

/**
 * コマンドを動かして標準出力を返す。終了コードが 0 でない・出力が空なら例外。
 * timeoutMs を過ぎたらプロセスを止めて例外（出力の読み取りも待たない）
 */
export async function runBuildCommand(cmd: string[], timeoutMs: number): Promise<string> {
  const proc = Bun.spawn(cmd, {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, NO_COLOR: "1" },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      proc.kill();
      reject(
        new Error(`[sandbox] Building the guest runtime did not finish within ${timeoutMs} ms`),
      );
    }, timeoutMs);
  });
  try {
    const [code, stderr, exitCode] = await Promise.race([
      Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]),
      timedOut,
    ]);
    if (exitCode !== 0 || code.length === 0) {
      throw new Error(
        `[sandbox] The guest runtime could not be built (exit ${exitCode}):\n${stderr}`,
      );
    }
    return code;
  } finally {
    clearTimeout(timer);
  }
}

/** guest/runtime.ts をまとめるコマンド（apps/backend/scripts/buildSidecar.ts も同じものを使う） */
export const guestRuntimeBuildCommand = (bun: string = process.execPath): string[] => [
  bun,
  "build",
  ENTRY,
  "--format",
  "iife",
  "--target",
  "browser",
  "--minify",
];

/**
 * サンドボックスの中で最初に評価するスクリプト。サーバーを 1 つの実行ファイルにまとめたとき（オフラインモードの
 * サイドカー）は、ソースも bun も無いので、ビルドが埋め込んだもの（UGE_SANDBOX_GUEST_RUNTIME）を使う
 */
export function loadGuestRuntime(): Promise<string> {
  const embedded = process.env.UGE_SANDBOX_GUEST_RUNTIME;
  if (embedded) return Promise.resolve(embedded);
  built ??= runBuildCommand(guestRuntimeBuildCommand(), buildTimeoutMs()).catch((err: unknown) => {
    built = null;
    throw err;
  });
  return built;
}
