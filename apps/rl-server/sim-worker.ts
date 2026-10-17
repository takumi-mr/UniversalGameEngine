// apps/rl-server/sim-worker.ts
//
// BatchSimulate を別スレッドで動かす Worker（Bun の Web Worker）。simPool.ts の SimulationPool が CPU の数だけ立てる。
// 起動時にゲーム（組み込み + EXTENSIONS_DIR）を自分のレジストリに読み込み、ready を返してから仕事を受ける。
// 1 つのメッセージ = BatchSimulateRequest の items の並びの一部（protobuf のバイト列のまま）。
// 読み込み・適用・書き出しまでここで行い、BatchSimulateResponse の items の並びのバイト列を返す（wire.ts）。
import { loadBundlesFromDir } from "@engine/extension-host/bundleDir";
import { simulateEncodedItems } from "@engine/rl-server/wire";

export type SimWorkerInput =
  | { type: "init"; extensionsDir: string }
  | { type: "batch"; id: number; segment: Uint8Array };

export type SimWorkerOutput =
  | { type: "ready" }
  | { type: "init-error"; error: string }
  | { type: "batch"; id: number; encoded: Uint8Array }
  | { type: "batch-error"; id: number; error: string };

/** Worker のグローバル（DOM の型の self とは postMessage の形が違うので、使う分だけ書く） */
interface WorkerScope {
  postMessage(message: SimWorkerOutput, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<SimWorkerInput>) => void) | null;
}
const scope = globalThis as unknown as WorkerScope;

scope.onmessage = (event) => {
  const input = event.data;
  if (input.type === "init") {
    loadBundlesFromDir(input.extensionsDir)
      .then(() => scope.postMessage({ type: "ready" }))
      .catch((err: unknown) =>
        scope.postMessage({
          type: "init-error",
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return;
  }
  try {
    const encoded = simulateEncodedItems(input.segment);
    // バイト列はコピーせずにメインスレッドへ渡す
    scope.postMessage({ type: "batch", id: input.id, encoded }, [encoded.buffer]);
  } catch (err) {
    scope.postMessage({
      type: "batch-error",
      id: input.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
