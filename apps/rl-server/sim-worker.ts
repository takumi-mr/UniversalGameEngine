// apps/rl-server/sim-worker.ts
//
// Simulate を別スレッドで動かす Worker（Bun の Web Worker）。simPool.ts の SimulationPool が CPU の数だけ立てる。
// 起動時にゲーム（組み込み + EXTENSIONS_DIR）を自分のレジストリに読み込み、ready を返してから仕事を受ける。
// - batch: BatchSimulateRequest の items の並びの一部（protobuf のバイト列のまま）。読み込み・適用・書き出しまでここで行い、
//   BatchSimulateResponse の items の並びのバイト列を返す（wire.ts）
// - states: 局面の番号での探索（stateStore.ts）。局面はこの Worker の表に覚えておく
import { loadBundlesFromDir } from "@engine/extension-host/bundleDir";
import { simulateEncodedItems } from "@engine/rl-server/wire";
import {
  runStatesOp,
  StateStore,
  type StatesOp,
  type StatesResult,
} from "@engine/rl-server/stateStore";

export type SimWorkerInput =
  | {
      type: "init";
      extensionsDir: string;
      /** バンドルをサンドボックスに入れずにネイティブで読む（RL_TRUST_EXTENSIONS） */
      trustExtensions: boolean;
      owner: number;
      epoch: number;
      stateIdleMs: number;
    }
  | { type: "batch"; id: number; segment: Uint8Array }
  | { type: "states"; id: number; request: StatesOp };

export type SimWorkerOutput =
  | { type: "ready" }
  | { type: "init-error"; error: string }
  | { type: "batch"; id: number; encoded: Uint8Array }
  | { type: "batch-error"; id: number; error: string }
  | { type: "states"; id: number; result: StatesResult }
  | { type: "states-error"; id: number; error: string }
  /** しばらく使われずに捨てたグループ（プールがグループの置き場所の控えを消す） */
  | { type: "swept"; groups: string[] };

/** Worker のグローバル（DOM の型の self とは postMessage の形が違うので、使う分だけ書く） */
interface WorkerScope {
  postMessage(message: SimWorkerOutput, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<SimWorkerInput>) => void) | null;
}
const scope = globalThis as unknown as WorkerScope;

let store: StateStore | undefined;

scope.onmessage = (event) => {
  const input = event.data;
  const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
  if (input.type === "init") {
    store = new StateStore(input.owner, input.epoch);
    const sweeper = setInterval(
      () => {
        const groups = store?.sweepIdle(Date.now(), input.stateIdleMs) ?? [];
        if (groups.length > 0) scope.postMessage({ type: "swept", groups });
      },
      Math.min(60_000, input.stateIdleMs),
    );
    (sweeper as { unref?: () => void }).unref?.();
    loadBundlesFromDir(input.extensionsDir, undefined, { trusted: input.trustExtensions })
      .then(() => scope.postMessage({ type: "ready" }))
      .catch((err: unknown) => scope.postMessage({ type: "init-error", error: errorText(err) }));
    return;
  }
  if (input.type === "states") {
    try {
      if (!store) throw new Error("the worker is not initialized");
      const result = runStatesOp(store, input.request);
      const transfer = result.op === "simulate" ? [result.bytes.buffer] : [];
      scope.postMessage({ type: "states", id: input.id, result }, transfer);
    } catch (err) {
      scope.postMessage({ type: "states-error", id: input.id, error: errorText(err) });
    }
    return;
  }
  try {
    const encoded = simulateEncodedItems(input.segment);
    // バイト列はコピーせずにメインスレッドへ渡す
    scope.postMessage({ type: "batch", id: input.id, encoded }, [encoded.buffer]);
  } catch (err) {
    scope.postMessage({ type: "batch-error", id: input.id, error: errorText(err) });
  }
};
