// apps/rl-server/simPool.ts
//
// Simulate を Worker（sim-worker.ts）に分けて並列に動かす。学習サーバーだけの仕組み（ゲームサーバーには無い）。
// Bun の Web Worker（グローバルの Worker）を使う（apps/backend の適合性テストと同じ）。
//
// BatchSimulate（局面の JSON を渡す経路）:
// - 届いた BatchSimulateRequest のバイト列を items の区切り（wire.ts の itemRanges）で切り分け、空いている Worker から
//   順に渡す。Worker が読み込み・適用・書き出しまで行い、返ってきたバイト列を順番どおりに連結すれば応答になる
//   （メインスレッドで 1 件ずつ読み書きすると、そこが詰まって Worker を増やしても速くならないため）
// - まとまりは minChunk 件より小さくしない（Worker とのやりとりの手間の方が大きくなるため）
// - 複数のクライアントから同時に来ても、Worker ごとに抱えている件数を見て少ない方へ渡す
// - Worker が落ちたら、その Worker に渡していた分はメインスレッドで計算し直して返し、Worker は立て直す
//
// 局面の番号の経路（RegisterStates / SimulateHandles / GetStates / ReleaseStates。stateStore.ts）:
// - 局面は Worker の表に覚えておく。1 つのグループ（1 局分の探索など）は 1 つの Worker に置き、
//   新しいグループは受け持ちの少ない Worker に置く（何局も同時に進めると、局ごとに Worker に散らばる）
// - 番号に表の持ち主が入っているので、番号ごとにその Worker へ送る
// - Worker が落ちたら、その Worker の局面は失われる（番号は STATE_NOT_FOUND になる。クライアントが局からやり直す）
//
// Worker が 0 のときはすべてメインスレッドで計算する（RL_SIM_WORKERS=0）。
import path from "node:path";
import {
  itemRanges,
  simulateEncodedItems,
  concatBytes,
  splitByLengths,
  encodeHandleResults,
} from "@engine/rl-server/wire";
import {
  MAIN_THREAD_OWNER,
  MAX_EPOCH,
  MAX_STATE_OWNERS,
  StateStore,
  handleOwner,
  runStatesOp,
  stateNotFound,
  type HandleSimulateItem,
  type StatesOp,
  type StatesResult,
} from "@engine/rl-server/stateStore";
import type { SimWorkerInput, SimWorkerOutput } from "@engine/rl-server/sim-worker";

const WORKER_PATH = path.resolve(__dirname, "sim-worker.ts");
/** Worker が落ちたあと立て直すまでの待ち時間（起動に失敗し続けても回し続けないように） */
const RESPAWN_DELAY_MS = 1000;
/** Worker がゲームを読み込み終えるまで待つ時間 */
const READY_TIMEOUT_MS = 60_000;
const DEFAULT_STATE_IDLE_MS = 10 * 60 * 1000;

export interface SimulationPoolOptions {
  /** Worker の数（0 ならメインスレッドだけ。上限 63） */
  workers: number;
  /** 1 つの Worker に渡すまとまりの最小の件数 */
  minChunk: number;
  /** Worker が読み込むビルド済みの拡張機能（メインスレッドと同じ EXTENSIONS_DIR） */
  extensionsDir: string;
  /** extensionsDir のバンドルをサンドボックスに入れずにネイティブで読む（RL_TRUST_EXTENSIONS） */
  trustExtensions?: boolean;
  /** 覚えている局面のグループを、使われないまま残しておく時間（ms） */
  stateIdleMs?: number;
}

interface Pending {
  /** 割り振りに使う件数 */
  count: number;
  onResult: (out: SimWorkerOutput) => void;
  /** Worker が落ちた・止めたとき */
  onLost: () => void;
}

interface Slot {
  /** 表の持ち主の番号（立て直しても同じ番号を使う。起動ごとの ID は変わる） */
  owner: number;
  worker: Worker;
  ready: boolean;
  /** 渡して結果を待っている仕事（id → 仕事） */
  pending: Map<number, Pending>;
  /** 渡して結果を待っている件数（BatchSimulate の割り振りに使う） */
  load: number;
}

export class SimulationPool {
  private readonly options: SimulationPoolOptions;
  private readonly slots: Slot[] = [];
  private nextId = 1;
  private closed = false;
  /** 起動ごとの ID（Worker を立てるたびに 1 つ進める。立て直す前の番号を別の局面と取り違えないため） */
  private nextEpoch = 1 + Math.floor(Math.random() * MAX_EPOCH);
  /** Worker が無いとき（・Worker がまだ居ないとき）の局面の表 */
  private readonly local: StateStore;
  private readonly stopLocalSweeper: () => void;
  /** グループ → 置いた表の持ち主 */
  private readonly groupOwner = new Map<string, number>();

  private constructor(options: SimulationPoolOptions) {
    this.options = options;
    this.local = new StateStore(MAIN_THREAD_OWNER, this.takeEpoch());
    const idleMs = this.stateIdleMs;
    const timer = setInterval(
      () => this.forgetGroups(this.local.sweepIdle(Date.now(), idleMs)),
      Math.min(60_000, idleMs),
    );
    (timer as { unref?: () => void }).unref?.();
    this.stopLocalSweeper = () => clearInterval(timer);
  }

  /** Worker を立て、全員がゲームを読み込み終えてから返す */
  static async start(options: SimulationPoolOptions): Promise<SimulationPool> {
    const pool = new SimulationPool(options);
    const workers = Math.min(Math.max(0, options.workers), MAX_STATE_OWNERS);
    await Promise.all(Array.from({ length: workers }, (_, owner) => pool.spawn(owner)));
    return pool;
  }

  /** 仕事を受けられる Worker の数 */
  get readyWorkers(): number {
    return this.slots.filter((s) => s.ready).length;
  }

  private get stateIdleMs(): number {
    return this.options.stateIdleMs ?? DEFAULT_STATE_IDLE_MS;
  }

  // ------------------------------------------------------------------ BatchSimulate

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
      return new Promise<Uint8Array>((resolve, reject) => {
        // segment は Worker が落ちたときの計算し直し用に手元に残すので、渡さず（transfer せず）複製させる
        this.post(slot, count, (id) => ({ type: "batch", id, segment }), {
          onResult: (out) => {
            if (out.type === "batch") resolve(out.encoded);
            else if (out.type === "batch-error") reject(new Error(out.error));
          },
          onLost: () => {
            try {
              resolve(simulateEncodedItems(segment));
            } catch (err) {
              reject(err instanceof Error ? err : new Error(String(err)));
            }
          },
        });
      });
    });
    return concatBytes(await Promise.all(parts));
  }

  // ------------------------------------------------------------------ 局面の番号

  /** 局面（JSON）を group に覚えて番号を返す（読めない JSON・知らないゲームは 0） */
  async registerStates(group: string, gameType: string, stateJsons: string[]): Promise<number[]> {
    const owner = this.ownerForGroup(group);
    const result = await this.statesOp(owner, { op: "register", group, gameType, stateJsons });
    if (result?.op !== "register") {
      // 置き先の Worker がちょうど落ちた。次の登録では別の Worker に置き直す
      this.forgetGroups([group]);
      throw new Error("The simulation worker stopped while registering states; retry");
    }
    return result.handles;
  }

  /** 番号の局面に 1 手ずつ適用し、SimulateHandlesResponse のバイト列を返す（items は入力と同じ順番） */
  async simulateHandles(items: HandleSimulateItem[]): Promise<Uint8Array> {
    const entries: Uint8Array[] = new Array(items.length);
    const byOwner = new Map<number, number[]>();
    items.forEach((item, i) => {
      const owner = handleOwner(item.handle);
      const list = byOwner.get(owner);
      if (list) list.push(i);
      else byOwner.set(owner, [i]);
    });
    await Promise.all(
      [...byOwner].map(async ([owner, indexes]) => {
        const subset = indexes.map((i) => items[i]!);
        const result = await this.statesOp(owner, { op: "simulate", items: subset });
        // 持ち主の Worker が居なければ、その局面は失われている
        const encoded =
          result?.op === "simulate"
            ? result
            : encodeHandleResults(subset.map((it) => stateNotFound(it.handle)));
        const parts = splitByLengths(encoded.bytes, encoded.lengths);
        indexes.forEach((i, k) => (entries[i] = parts[k]!));
      }),
    );
    return concatBytes(entries);
  }

  /** 番号の局面の JSON（無い番号は空文字。入力と同じ順番） */
  async getStates(handles: number[]): Promise<string[]> {
    const out: string[] = new Array(handles.length).fill("");
    const byOwner = new Map<number, number[]>();
    handles.forEach((h, i) => {
      const owner = handleOwner(h);
      const list = byOwner.get(owner);
      if (list) list.push(i);
      else byOwner.set(owner, [i]);
    });
    await Promise.all(
      [...byOwner].map(async ([owner, indexes]) => {
        const result = await this.statesOp(owner, {
          op: "get",
          handles: indexes.map((i) => handles[i]!),
        });
        if (result?.op === "get") indexes.forEach((i, k) => (out[i] = result.stateJsons[k] ?? ""));
      }),
    );
    return out;
  }

  /** 番号の局面と、グループの局面すべてを捨てる（無いものは無視する） */
  async releaseStates(handles: number[], groups: string[]): Promise<void> {
    const handlesByOwner = new Map<number, number[]>();
    for (const h of handles) {
      const owner = handleOwner(h);
      const list = handlesByOwner.get(owner);
      if (list) list.push(h);
      else handlesByOwner.set(owner, [h]);
    }
    const groupsByOwner = new Map<number, string[]>();
    for (const g of groups) {
      const owner = this.groupOwner.get(g);
      if (owner === undefined) continue;
      this.groupOwner.delete(g);
      const list = groupsByOwner.get(owner);
      if (list) list.push(g);
      else groupsByOwner.set(owner, [g]);
    }
    const owners = new Set([...handlesByOwner.keys(), ...groupsByOwner.keys()]);
    await Promise.all(
      [...owners].map((owner) =>
        this.statesOp(owner, {
          op: "release",
          handles: handlesByOwner.get(owner) ?? [],
          groups: groupsByOwner.get(owner) ?? [],
        }),
      ),
    );
  }

  /** テスト用: 表の持ち主ごとの覚えている局面の数（メインスレッドの表だけ。Worker の分は数えない） */
  get localStateCount(): number {
    return this.local.size;
  }

  /** テスト用: Worker を 1 つ落とす（落ちたときの計算し直しと立て直しを確かめる） */
  terminateWorkerForTest(index = 0): void {
    this.slots[index]?.worker.terminate();
  }

  /** Worker をすべて止める（以後はメインスレッドで計算する） */
  close(): void {
    this.closed = true;
    this.stopLocalSweeper();
    for (const slot of this.slots.splice(0)) this.retire(slot);
  }

  /**
   * 表の持ち主に局面の仕事を渡す。持ち主の Worker が居なければ（落ちた・知らない番号）undefined。
   * メインスレッドの表ならその場で行う
   */
  private statesOp(owner: number, request: StatesOp): Promise<StatesResult | undefined> {
    if (owner === MAIN_THREAD_OWNER) return Promise.resolve(runStatesOp(this.local, request));
    const slot = this.slots.find((s) => s.owner === owner && s.ready);
    if (!slot) return Promise.resolve(undefined);
    const count = request.op === "simulate" ? request.items.length : 0;
    return new Promise((resolve, reject) => {
      this.post(slot, count, (id) => ({ type: "states", id, request }), {
        onResult: (out) => {
          if (out.type === "states") resolve(out.result);
          else if (out.type === "states-error") reject(new Error(out.error));
        },
        onLost: () => resolve(undefined),
      });
    });
  }

  /** グループの置き先。新しいグループは受け持ちの少ない Worker に置く（Worker が居なければメインスレッド） */
  private ownerForGroup(group: string): number {
    const known = this.groupOwner.get(group);
    if (
      known !== undefined &&
      (known === MAIN_THREAD_OWNER || this.slots.some((s) => s.owner === known && s.ready))
    ) {
      return known;
    }
    const ready = this.slots.filter((s) => s.ready);
    let owner = MAIN_THREAD_OWNER;
    if (ready.length > 0) {
      const counts = new Map<number, number>(ready.map((s) => [s.owner, 0]));
      for (const o of this.groupOwner.values())
        if (counts.has(o)) counts.set(o, counts.get(o)! + 1);
      owner = [...counts].sort((a, b) => a[1] - b[1])[0]![0];
    }
    this.groupOwner.set(group, owner);
    return owner;
  }

  private forgetGroups(groups: readonly string[], owner?: number): void {
    for (const g of groups) {
      if (owner === undefined || this.groupOwner.get(g) === owner) this.groupOwner.delete(g);
    }
  }

  private takeEpoch(): number {
    const epoch = this.nextEpoch;
    this.nextEpoch = (this.nextEpoch % MAX_EPOCH) + 1;
    return epoch;
  }

  private post(
    slot: Slot,
    count: number,
    message: (id: number) => SimWorkerInput,
    handlers: Omit<Pending, "count">,
  ): void {
    const id = this.nextId++;
    slot.pending.set(id, { count, ...handlers });
    slot.load += count;
    slot.worker.postMessage(message(id));
  }

  private spawn(owner: number): Promise<void> {
    const slot: Slot = {
      owner,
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
        if (out.type === "swept") {
          this.forgetGroups(out.groups, slot.owner);
          return;
        }
        const pending = slot.pending.get(out.id);
        if (!pending) return;
        slot.pending.delete(out.id);
        slot.load -= pending.count;
        pending.onResult(out);
      };
      // 落ちたら（ルールの例外がスレッドを壊した・メモリ不足など）、渡していた分を片付けて同じ持ち主の番号で立て直す
      const crashed = (reason: string) => {
        if (!this.slots.includes(slot)) return;
        console.error(`[rl-server] a simulation worker stopped (${reason}); restarting it`);
        this.drop(slot);
        markReady(false);
        if (!this.closed) {
          setTimeout(() => {
            if (!this.closed) void this.spawn(owner);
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
        trustExtensions: this.options.trustExtensions ?? false,
        owner,
        epoch: this.takeEpoch(),
        stateIdleMs: this.stateIdleMs,
      } satisfies SimWorkerInput);
    });
  }

  /** Worker を一覧から外して止める（抱えていた分を片付け、その Worker に置いたグループを忘れる） */
  private drop(slot: Slot): void {
    const index = this.slots.indexOf(slot);
    if (index >= 0) this.slots.splice(index, 1);
    for (const [g, o] of this.groupOwner) if (o === slot.owner) this.groupOwner.delete(g);
    this.retire(slot);
  }

  private retire(slot: Slot): void {
    slot.ready = false;
    slot.worker.terminate();
    const pending = [...slot.pending.values()];
    slot.pending.clear();
    slot.load = 0;
    for (const p of pending) p.onLost();
  }
}
