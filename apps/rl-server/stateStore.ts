// apps/rl-server/stateStore.ts
//
// 局面の番号（ハンドル）と局面の表。TrainingService の RegisterStates / SimulateHandles / GetStates / ReleaseStates の中身。
// 1 つの表は 1 つのスレッド（Worker、Worker が無ければメインスレッド）が持ち、局面はオブジェクトのまま覚えておく
// （JSON にしないので、往復の通信も読み書きも要らない）。
//
// 番号 = (起動ごとの ID × 64 + 表の持ち主の番号) × 2^35 + 通し番号。2^53 未満なので JS の数値のまま扱える。
// - 通し番号は増える一方で使い回さない。持ち主の番号が入っているので、表どうしでも重ならない（送り先も番号で分かる）
// - 起動ごとの ID は、Worker を立て直すたびに変える。古い番号は別の局面ではなく「無い番号」になる
// 局面はグループ（1 局分の探索など、クライアントが決める名前）にまとめ、グループごと捨てられる。
// しばらく使われないグループは sweepIdle で捨てる。
import type { BaseGameState } from "@engine/sdk";
import { RlSimulator } from "@engine/shared/rl/RlEnvironment";
import type { HandleSimulateResponse } from "@engine/shared/network/generated/universal_game_engine/HandleSimulateResponse";
import { lookupGame, normalizeGameType } from "@engine/rl-server/simulate";
import { encodeHandleResults } from "@engine/rl-server/wire";

const SEQ_SPACE = 2 ** 35;
const OWNER_SPACE = 64;
/** 起動ごとの ID の範囲（1〜MAX_EPOCH。0 は使わないので、番号 0 は「無し」を表せる） */
export const MAX_EPOCH = 4095;
/** Worker が無いときにメインスレッドが持つ表の持ち主の番号 */
export const MAIN_THREAD_OWNER = OWNER_SPACE - 1;
/** Worker の数の上限（持ち主の番号に入る数。MAIN_THREAD_OWNER は除く） */
export const MAX_STATE_OWNERS = OWNER_SPACE - 1;

export const STATE_NOT_FOUND = "STATE_NOT_FOUND";

export const encodeHandle = (epoch: number, owner: number, seq: number): number =>
  (epoch * OWNER_SPACE + owner) * SEQ_SPACE + seq;
/** 番号の局面を持っている表の持ち主 */
export const handleOwner = (handle: number): number => Math.floor(handle / SEQ_SPACE) % OWNER_SPACE;
const handleEpoch = (handle: number): number => Math.floor(handle / (SEQ_SPACE * OWNER_SPACE));

export interface HandleSimulateItem {
  handle: number;
  playerId: string;
  actionId: number;
}

/** 局面が無いときの結果 */
export const stateNotFound = (handle: number): HandleSimulateResponse => ({
  handle: 0,
  stateTensor: [],
  legalActionIds: [],
  reward: 0,
  isFinished: false,
  activePlayers: [],
  error: `${STATE_NOT_FOUND}: no state for handle ${handle}`,
});

interface Entry {
  state: BaseGameState;
  gameType: string;
  group: string;
}

interface Group {
  seqs: Set<number>;
  lastUsed: number;
}

export class StateStore {
  readonly owner: number;
  readonly epoch: number;
  private seq = 0;
  private readonly entries = new Map<number, Entry>();
  private readonly groups = new Map<string, Group>();
  private readonly simulator = new RlSimulator();

  constructor(owner: number, epoch: number) {
    if (!Number.isInteger(owner) || owner < 0 || owner >= OWNER_SPACE) {
      throw new Error(`state owner must be 0..${OWNER_SPACE - 1}: ${owner}`);
    }
    if (!Number.isInteger(epoch) || epoch < 1 || epoch > MAX_EPOCH) {
      throw new Error(`state epoch must be 1..${MAX_EPOCH}: ${epoch}`);
    }
    this.owner = owner;
    this.epoch = epoch;
  }

  /** 覚えている局面の数 */
  get size(): number {
    return this.entries.size;
  }

  /** 局面（JSON）を group に覚えて番号を返す。読めない JSON・知らないゲームは 0 */
  register(group: string, gameType: string, stateJsons: readonly string[]): number[] {
    const type = normalizeGameType(gameType);
    if (!lookupGame(type).ok) return stateJsons.map(() => 0);
    return stateJsons.map((json) => {
      let state: BaseGameState;
      try {
        state = JSON.parse(json);
      } catch {
        return 0;
      }
      if (!state || typeof state !== "object") return 0;
      return this.add(group, type, state);
    });
  }

  /** 番号の局面に 1 手ずつ適用する。適用後の局面は元の局面と同じグループに覚える（終局した局面は覚えない） */
  simulate(items: readonly HandleSimulateItem[]): HandleSimulateResponse[] {
    const now = Date.now();
    return items.map(({ handle, playerId, actionId }) => {
      const entry = this.find(handle);
      if (!entry) return stateNotFound(handle);
      const found = lookupGame(entry.gameType);
      if (!found.ok) return { ...stateNotFound(handle), error: found.error };
      const group = this.groups.get(entry.group);
      if (group) group.lastUsed = now;
      try {
        const result = this.simulator.simulateState(
          found.key,
          found.game,
          entry.state,
          playerId,
          actionId,
        );
        if (!result.ok) return { ...stateNotFound(handle), error: result.error };
        const { next, ...observed } = result;
        return {
          ...observed,
          handle: observed.isFinished ? 0 : this.add(entry.group, entry.gameType, next),
          error: "",
        };
      } catch (err) {
        return {
          ...stateNotFound(handle),
          error: err instanceof Error ? err.message : String(err),
        };
      }
    });
  }

  /** 番号の局面の JSON（無い番号は空文字） */
  getJson(handles: readonly number[]): string[] {
    return handles.map((handle) => {
      const entry = this.find(handle);
      return entry ? JSON.stringify(entry.state) : "";
    });
  }

  /** 番号の局面と、グループの局面すべてを捨てる（無いものは無視する） */
  release(handles: readonly number[], groups: readonly string[]): void {
    for (const handle of handles) {
      if (handleEpoch(handle) !== this.epoch || handleOwner(handle) !== this.owner) continue;
      const seq = handle % SEQ_SPACE;
      const entry = this.entries.get(seq);
      if (!entry) continue;
      this.entries.delete(seq);
      const group = this.groups.get(entry.group);
      group?.seqs.delete(seq);
      if (group && group.seqs.size === 0) this.groups.delete(entry.group);
    }
    for (const name of groups) this.dropGroup(name);
  }

  /** idleMs より長く使われていないグループを捨て、捨てたグループの名前を返す */
  sweepIdle(now: number, idleMs: number): string[] {
    const swept: string[] = [];
    for (const [name, group] of this.groups) {
      if (now - group.lastUsed > idleMs) {
        this.dropGroup(name);
        swept.push(name);
      }
    }
    return swept;
  }

  private add(groupName: string, gameType: string, state: BaseGameState): number {
    const seq = ++this.seq;
    if (seq >= SEQ_SPACE) throw new Error("state handles are exhausted; restart the RL server");
    this.entries.set(seq, { state, gameType, group: groupName });
    let group = this.groups.get(groupName);
    if (!group) {
      group = { seqs: new Set(), lastUsed: Date.now() };
      this.groups.set(groupName, group);
    }
    group.seqs.add(seq);
    group.lastUsed = Date.now();
    return encodeHandle(this.epoch, this.owner, seq);
  }

  private find(handle: number): Entry | undefined {
    if (!Number.isSafeInteger(handle) || handle <= 0) return undefined;
    if (handleEpoch(handle) !== this.epoch || handleOwner(handle) !== this.owner) return undefined;
    return this.entries.get(handle % SEQ_SPACE);
  }

  private dropGroup(name: string): void {
    const group = this.groups.get(name);
    if (!group) return;
    for (const seq of group.seqs) this.entries.delete(seq);
    this.groups.delete(name);
  }
}

// ------------------------------------------------------------------ Worker とのやりとり
export type StatesOp =
  | { op: "register"; group: string; gameType: string; stateJsons: string[] }
  | { op: "simulate"; items: HandleSimulateItem[] }
  | { op: "get"; handles: number[] }
  | { op: "release"; handles: number[]; groups: string[] };

export type StatesResult =
  | { op: "register"; handles: number[] }
  | { op: "simulate"; bytes: Uint8Array; lengths: number[] }
  | { op: "get"; stateJsons: string[] }
  | { op: "release" };

/** 局面の表への 1 回分の仕事（Worker が無いときはメインスレッドでも同じものを呼ぶ） */
export function runStatesOp(target: StateStore, request: StatesOp): StatesResult {
  switch (request.op) {
    case "register":
      return {
        op: "register",
        handles: target.register(request.group, request.gameType, request.stateJsons),
      };
    case "simulate":
      return { op: "simulate", ...encodeHandleResults(target.simulate(request.items)) };
    case "get":
      return { op: "get", stateJsons: target.getJson(request.handles) };
    case "release":
      target.release(request.handles, request.groups);
      return { op: "release" };
  }
}
