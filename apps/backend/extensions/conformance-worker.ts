// apps/backend/extensions/conformance-worker.ts
//
// インストールしようとしている拡張機能の適合性テスト（@engine/shared/conformance）を別スレッドで走らせる Worker。
// ルールは同期的に動くので、無限ループするルールでもメインスレッドを止めないよう、ここで動かして制限時間で打ち切る
// （runConformance.ts の runConformanceInWorker）。この Worker のレジストリには登録しない。
// Bun の Web Worker として動く（メッセージで { root } を受け取り、結果を 1 回だけ返す）。
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadExtensionBundle } from "@engine/extension-host/bundle";
import { coreSharedModules, installSharedModules } from "@engine/extension-host/sharedModules";
import {
  runGameConformance,
  type ConformanceReport,
} from "@engine/shared/conformance/gameConformance";

export interface ConformanceWorkerInput {
  /** 展開済みのバンドルのディレクトリ */
  root: string;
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

async function run({ root }: ConformanceWorkerInput): Promise<ConformanceWorkerOutput> {
  installSharedModules(coreSharedModules);
  const { extensions } = await loadExtensionBundle({
    manifest: JSON.parse(await readFile(join(root, "manifest.json"), "utf8")),
    target: "server",
    importEntry: (path) => import(pathToFileURL(join(root, path)).href),
  });
  return { ok: true, reports: extensions.map((def) => runGameConformance(def)) };
}

scope.onmessage = (event) => {
  run(event.data)
    .then((out) => scope.postMessage(out))
    .catch((err: unknown) =>
      scope.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    );
};
