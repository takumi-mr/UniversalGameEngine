// apps/rl-server/simPool.ts
//
// BatchSimulate を Worker（sim-worker.ts）に分けて並列に動かす。学習サーバーだけの仕組み（ゲームサーバーには無い）。
// - 届いた BatchSimulateRequest のバイト列を items の区切り（wire.ts の itemRanges）で切り分け、空いている Worker から
//   順に渡す。Worker が読み込み・適用・書き出しまで行い、返ってきたバイト列を順番どおりに連結すれば応答になる
//   （メインスレッドで 1 件ずつ読み書きすると、そこが詰まって Worker を増やしても速くならないため）
// - まとまりは minChunk 件より小さくしない（Worker とのやりとりの手間の方が大きくなるため）。
//   小さな Batch もメインスレッドでは計算しない（メインスレッドは gRPC の受け答えに空けておく方が速い）
// - 複数のクライアントから同時に来ても、Worker ごとに抱えている件数を見て少ない方へ渡す
// - Worker が落ちたら、その Worker に渡していた分はメインスレッドで計算し直して返し、Worker は立て直す
// Worker が 0 のときはすべてメインスレッドで計算する（RL_SIM_WORKERS=0）。
// Bun の Web Worker（グローバルの Worker）を使う（apps/backend の適合性テストと同じ）。
import path from "node:path";
import { itemRanges, simulateEncodedItems } from "@engine/rl-server/wire";
import type { SimWorkerInput, SimWorkerOutput } from "@engine/rl-server/sim-worker";

const WORKER_PATH = path.resolve(__dirname, "sim-worker.ts");
/** Worker が落ちたあと立て直すまでの待ち時間（起動に失敗し続けても回し続けないように） */
const RESPAWN_DELAY_MS = 1000;
/** Worker がゲームを読み込み終えるまで待つ時間 */
const READY_TIMEOUT_MS = 60_000;

export interface SimulationPoolOptions {
  /** Worker の数（0 ならメインスレッドだけ） */
  workers: number;
  /** 1 つの Worker に渡すまとまりの最小の件数 */
  minChunk: number;
  /** Worker が読み込むビルド済みの拡張機能（メインスレッドと同じ EXTENSIONS_DIR） */
  extensionsDir: string;
}

interface Chunk {
  segment: Uint8Array;
  count: number;
  resolve: (encoded: Uint8Array) => void;
  reject: (err: Error) => void;
}

interface Slot {
  worker: Worker;
  ready: boolean;
  /** 渡して結果を待っているまとまり（id → まとまり） */
  pending: Map<number, Chunk>;
  /** 渡して結果を待っている件数（割り振りに使う） */
  load: number;
}

export class SimulationPool {
  private readonly options: SimulationPoolOptions;
  private readonly slots: Slot[] = [];
  private nextId = 1;
  private closed = false;

  private constructor(options: SimulationPoolOptions) {
    this.options = options;
  }

  /** Worker を立て、全員がゲームを読み込み終えてから返す */
  static async start(options: SimulationPoolOptions): Promise<SimulationPool> {
    const pool = new SimulationPool(options);
    await Promise.all(Array.from({ length: options.workers }, () => pool.spawn()));
    return pool;
  }

  /** 仕事を受けられる Worker の数 */
  get readyWorkers(): number {
    return this.slots.filter((s) => s.ready).length;
  }

  /**
   * BatchSimulateRequest のバイト列を受け取り、BatchSimulateResponse のバイト列を返す（items は入力と同じ順番）。
   * 壊れたバイト列なら例外
   */
  async runEncoded(request: Uint8Array): Promise<Uint8Array> {
    const ranges = itemRanges(request);
    const ready = this.slots.filter((s) => s.ready);
    const { minChunk } = this.options;
    if (ready.length === 0 || ranges.length === 0) return simulateEncodedItems(request);

    const chunkCount = Math.max(1, Math.min(ready.length, Math.floor(ranges.length / minChunk)));
    const size = Math.ceil(ranges.length / chunkCount);
    // 抱えている件数の少ない Worker から使う
    const targets = [...ready].sort((a, b) => a.load - b.load).slice(0, chunkCount);
    const parts = targets.map((slot, i) => {
      const first = ranges[i * size];
      const last = ranges[Math.min((i + 1) * size, ranges.length) - 1];
      if (!first || !last) return Promise.resolve(new Uint8Array(0));
      // 連続した範囲を 1 回でコピーして渡す（元のバイト列ごと Worker へ複製しないように）
      const segment = request.slice(first[0], last[1]);
      const count = Math.min((i + 1) * size, ranges.length) - i * size;
      return this.send(slot, segment, count);
    });
    return concat(await Promise.all(parts));
  }

  /** テスト用: Worker を 1 つ落とす（落ちたときの計算し直しと立て直しを確かめる） */
  terminateWorkerForTest(index = 0): void {
    this.slots[index]?.worker.terminate();
  }

  /** Worker をすべて止める（以後はメインスレッドで計算する） */
  close(): void {
    this.closed = true;
    for (const slot of this.slots.splice(0)) this.retire(slot);
  }

  private send(slot: Slot, segment: Uint8Array, count: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      slot.pending.set(id, { segment, count, resolve, reject });
      slot.load += count;
      // segment は Worker が落ちたときの計算し直し用に手元に残すので、渡さず（transfer せず）複製させる
      slot.worker.postMessage({ type: "batch", id, segment } satisfies SimWorkerInput);
    });
  }

  private settle(slot: Slot, id: number): Chunk | undefined {
    const chunk = slot.pending.get(id);
    if (!chunk) return undefined;
    slot.pending.delete(id);
    slot.load -= chunk.count;
    return chunk;
  }

  private spawn(): Promise<void> {
    const slot: Slot = {
      worker: new Worker(WORKER_PATH),
      ready: false,
      pending: new Map(),
      load: 0,
    };
    this.slots.push(slot);

    return new Promise<void>((resolveReady) => {
      let readied = false;
      const markReady = (ok: boolean) => {
        if (readied) return;
        readied = true;
        clearTimeout(timer);
        slot.ready = ok;
        resolveReady();
      };
      const timer = setTimeout(() => {
        console.error("[rl-server] a simulation worker did not get ready in time");
        this.drop(slot);
        markReady(false);
      }, READY_TIMEOUT_MS);

      slot.worker.onmessage = (event: MessageEvent<SimWorkerOutput>) => {
        const out = event.data;
        if (out.type === "ready") return markReady(true);
        if (out.type === "init-error") {
          console.error(`[rl-server] a simulation worker failed to load games: ${out.error}`);
          this.drop(slot);
          return markReady(false);
        }
        if (out.type === "batch-error") {
          this.settle(slot, out.id)?.reject(new Error(out.error));
          return;
        }
        this.settle(slot, out.id)?.resolve(out.encoded);
      };
      // 落ちたら（ルールの例外がスレッドを壊した・メモリ不足など）、渡していた分をメインスレッドで計算して立て直す
      const crashed = (reason: string) => {
        if (!this.slots.includes(slot)) return;
        console.error(`[rl-server] a simulation worker stopped (${reason}); restarting it`);
        this.drop(slot);
        markReady(false);
        if (!this.closed) {
          setTimeout(() => {
            if (!this.closed) void this.spawn();
          }, RESPAWN_DELAY_MS).unref?.();
        }
      };
      slot.worker.onerror = (event: ErrorEvent) => {
        event.preventDefault();
        crashed(event.message || "error");
      };
      slot.worker.addEventListener("close", () => crashed("exited"));
      slot.worker.postMessage({
        type: "init",
        extensionsDir: this.options.extensionsDir,
      } satisfies SimWorkerInput);
    });
  }

  /** Worker を一覧から外して止める（抱えていた分はメインスレッドで計算して返す） */
  private drop(slot: Slot): void {
    const index = this.slots.indexOf(slot);
    if (index >= 0) this.slots.splice(index, 1);
    this.retire(slot);
  }

  private retire(slot: Slot): void {
    slot.ready = false;
    slot.worker.terminate();
    for (const chunk of slot.pending.values()) {
      try {
        chunk.resolve(simulateEncodedItems(chunk.segment));
      } catch (err) {
        chunk.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
    slot.pending.clear();
    slot.load = 0;
  }
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}
