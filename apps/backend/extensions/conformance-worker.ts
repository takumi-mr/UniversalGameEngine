// apps/backend/extensions/conformance-worker.ts
//
// インストールしようとしている拡張機能の適合性テスト（@engine/shared/conformance）を別スレッドで走らせる Worker。
// ルールは同期的に動くので、無限ループするルールでもメインスレッドを止めないよう、ここで動かして制限時間で打ち切る
// （runConformance.ts の runConformanceInWorker）。この Worker のレジストリには登録しない。
// Bun の Web Worker として動く（メッセージで { root } を受け取り、結果を 1 回だけ返す）。
// バンドルは本番と同じくサンドボックスで読む（readBundleAt）ので、サンドボックスで動かないバンドルはここで落ちる。
import { readBundleAt } from "@engine/extension-host/bundleDir";
import { trustPolicyFromEnv } from "@engine/extension-host/trust";
import {
  runGameConformance,
  type ConformanceReport,
} from "@engine/shared/conformance/gameConformance";

export interface ConformanceWorkerInput {
  /** 展開済みのバンドルのディレクトリ */
  root: string;
  /**
   * 署名の判定の設定（呼んだ側の EXTENSION_TRUSTED_KEYS / EXTENSION_ALLOW_UNSIGNED）。
   * Worker の環境変数は起動した時点のものなので、呼んだ側と同じ判定になるように渡す
   */
  trust: { trustedKeys?: string; allowUnsigned?: string };
}

export type ConformanceWorkerOutput =
  | { ok: true; reports: ConformanceReport[] }
  | { ok: false; error: string };

/** Worker のグローバル（DOM の型の self とは postMessage の形が違うので、使う分だけ書く） */
interface WorkerScope {
  postMessage(message: ConformanceWorkerOutput): void;
  onmessage: ((event: MessageEvent<ConformanceWorkerInput>) => void) | null;
}
const scope = globalThis as unknown as WorkerScope;

async function run({ root, trust }: ConformanceWorkerInput): Promise<ConformanceWorkerOutput> {
  const policy = await trustPolicyFromEnv({
    EXTENSION_TRUSTED_KEYS: trust.trustedKeys,
    EXTENSION_ALLOW_UNSIGNED: trust.allowUnsigned,
  });
  const { extensions } = await readBundleAt(root, { policy });
  return { ok: true, reports: extensions.map((def) => runGameConformance(def)) };
}

scope.onmessage = (event) => {
  run(event.data)
    .then((out) => scope.postMessage(out))
    .catch((err: unknown) =>
      scope.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    );
};
