// apps/backend/extensions/runConformance.ts
//
// 展開済みのバンドルの適合性テストを Worker で走らせ、制限時間を過ぎたら打ち切る。
// Bun の Web Worker（グローバルの Worker）を使う（worker_threads はテストでプロセス全体にモックされることがあるため）。
import path from "node:path";
import type { ConformanceReport } from "@engine/shared/conformance/gameConformance";
import type {
  ConformanceWorkerInput,
  ConformanceWorkerOutput,
} from "@engine/backend/extensions/conformance-worker";

// 1 つの実行ファイルにまとめたとき（オフラインモードのサイドカー）は、同梱したエントリをソースの名前の
// 相対パスで指す（WorkerAIPlayer と同じ。scripts/buildSidecar.ts）
const WORKER_PATH = process.env.UGE_STANDALONE_BUILD
  ? "./conformance-worker.ts"
  : path.resolve(__dirname, "conformance-worker.ts");

export class ConformanceTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`The conformance tests did not finish within ${timeoutMs} ms`);
    this.name = "ConformanceTimeoutError";
  }
}

/** バンドル（root）の全ゲームの適合性テストの結果。読み込めなければ例外 */
export function runConformanceInWorker(
  root: string,
  timeoutMs: number,
): Promise<ConformanceReport[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_PATH);
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      fn();
    };
    const timer = setTimeout(
      () => finish(() => reject(new ConformanceTimeoutError(timeoutMs))),
      timeoutMs,
    );
    worker.onmessage = (event: MessageEvent<ConformanceWorkerOutput>) => {
      const out = event.data;
      finish(() => (out.ok ? resolve(out.reports) : reject(new Error(out.error))));
    };
    worker.onerror = (event: ErrorEvent) => {
      event.preventDefault();
      finish(() => reject(new Error(event.message || "The conformance worker failed")));
    };
    worker.addEventListener("close", () =>
      finish(() => reject(new Error("The conformance worker exited unexpectedly"))),
    );
    worker.postMessage({
      root,
      trust: {
        trustedKeys: process.env.EXTENSION_TRUSTED_KEYS,
        allowUnsigned: process.env.EXTENSION_ALLOW_UNSIGNED,
      },
    } satisfies ConformanceWorkerInput);
  });
}
