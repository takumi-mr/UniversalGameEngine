// packages/shared/replay/ReplayTree.ts
//
// 分岐リプレイ（時間旅行）の局面の木。
// 記録の本線（initialState + actions）を UniversalEngine.dispatch で全部たどってノードにし、
// 任意のノードから別の手を指すと、そのノードの子（分岐）が増える。
// - 乱数は終局で開示された finalServerSeed と局面の prngConfig.nonce から続けるので、本線と同じ展開の続きになる
// - 手の適用は本番と同じ dispatch（合法判定・勝敗判定・version/hash）を通す
// - 保存するのは「親 + アクション」だけ。局面は復元のたびに指し直して作る（決定論的）
import type { BaseGameAction, BaseGameState, GameRecord, GameRuleset } from "@engine/sdk";
import { UniversalEngine } from "@engine/shared/UniversalEngine";

export interface ReplayNode<S extends BaseGameState, A extends BaseGameAction> {
  id: string;
  /** 根は null */
  parentId: string | null;
  /** このノードへ進めたアクション（根は null） */
  action: A | null;
  state: S;
  /** 根からの手数 */
  depth: number;
  /** 記録の本線上のノードか（分岐は false） */
  mainline: boolean;
}

/** 分岐の保存形式（本線は記録そのものなので含めない） */
export interface ReplayBranchesJson {
  /** 本線のアクション数（記録と食い違っていたら読み込まない） */
  mainlineLength: number;
  /** 作成順。parent は本線なら "n<step>"、分岐なら先に出てきたノードの id */
  branches: { id: string; parent: string; action: BaseGameAction }[];
}

export interface PlayResult<S extends BaseGameState, A extends BaseGameAction> {
  ok: boolean;
  node?: ReplayNode<S, A>;
  /** すでに同じ手の子があって、新しく作らなかった */
  existing?: boolean;
}

type AnyRecord<S extends BaseGameState, A extends BaseGameAction> = GameRecord<S, A>;

export class ReplayTree<S extends BaseGameState, A extends BaseGameAction> {
  private readonly nodes = new Map<string, ReplayNode<S, A>>();
  private readonly childIds = new Map<string, string[]>();
  private readonly engine: UniversalEngine<S, A, Record<string, unknown>>;
  private readonly serverSeed: string | undefined;
  /** 本線のノード id（先頭が根） */
  public readonly mainline: string[] = [];
  private nextBranch = 0;

  private readonly rules: GameRuleset<S, A>;

  constructor(rules: GameRuleset<S, A>, record: AnyRecord<S, A>) {
    this.rules = rules;
    this.serverSeed = record.finalServerSeed;
    this.engine = new UniversalEngine<S, A, Record<string, unknown>>(rules, {
      clientSeed: record.clientSeed,
      serverSeed: record.finalServerSeed,
    });

    const start = record.snapshotState ?? record.initialState;
    const root = this.add(null, null, this.withSeed(start), true);
    this.mainline.push(root.id);

    let current = root;
    for (let i = 0; i < record.actions.length; i++) {
      const next = this.apply(current.state, record.actions[i], true);
      if (!next) {
        throw new Error(
          `Failed to replay action at step ${i + 1}: ${JSON.stringify(record.actions[i])}`,
        );
      }
      current = this.add(current.id, record.actions[i], next, true);
      this.mainline.push(current.id);
    }
  }

  get rootId(): string {
    return this.mainline[0];
  }

  get size(): number {
    return this.nodes.size;
  }

  node(id: string): ReplayNode<S, A> {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`Unknown replay node: ${id}`);
    return n;
  }

  has(id: string): boolean {
    return this.nodes.has(id);
  }

  children(id: string): ReplayNode<S, A>[] {
    return (this.childIds.get(id) ?? []).map((c) => this.node(c));
  }

  /** 根から id までのノード（根を含む） */
  path(id: string): ReplayNode<S, A>[] {
    const out: ReplayNode<S, A>[] = [];
    for (let n: ReplayNode<S, A> | undefined = this.node(id); n; ) {
      out.push(n);
      n = n.parentId === null ? undefined : this.node(n.parentId);
    }
    return out.reverse();
  }

  /** 指し手を持つ（手番の）プレイヤー */
  actors(id: string): string[] {
    const state = this.node(id).state;
    if (state.status !== "PLAYING") return [];
    return (state.activePlayers ?? []).filter(
      (p) => this.rules.getLegalActions(state, p).length > 0,
    );
  }

  legalActions(id: string, playerId: string): A[] {
    const state = this.node(id).state;
    return state.status === "PLAYING" ? this.rules.getLegalActions(state, playerId) : [];
  }

  /**
   * playerId が見える範囲の局面（AI に渡す用）。見えない情報があるときは hidden: true でマスクした局面を返す。
   * 終局後に開示された記録でも、分岐の続きを AI に指させるときは相手の手札を覗かせない
   */
  aiView(id: string, playerId: string): { state: S; hidden: boolean } {
    this.engine.loadState(jsonClone(this.node(id).state), []);
    const hidden = this.engine.hasHiddenInformationFor(playerId);
    return {
      state: hidden ? this.engine.getMaskedState(playerId) : this.engine.getState(),
      hidden,
    };
  }

  isFinished(id: string): boolean {
    return this.node(id).state.status === "FINISHED";
  }

  /**
   * id の局面から action を指し、子ノードを返す。
   * 同じ手の子が既にあればそれを返す。不正な手・終局後の手は ok: false
   */
  play(id: string, action: A): PlayResult<S, A> {
    const parent = this.node(id);
    if (parent.state.status !== "PLAYING") return { ok: false };
    const key = actionKey(action);
    for (const child of this.children(id)) {
      if (child.action && actionKey(child.action) === key) {
        return { ok: true, node: child, existing: true };
      }
    }
    const next = this.apply(parent.state, action, false);
    if (!next) return { ok: false };
    return { ok: true, node: this.add(id, action, next, false) };
  }

  /** 本線からはみ出した（分岐の）ノードを作成順に保存する */
  toJSON(): ReplayBranchesJson {
    const branches: ReplayBranchesJson["branches"] = [];
    for (const n of this.nodes.values()) {
      if (n.mainline || n.parentId === null || !n.action) continue;
      branches.push({ id: n.id, parent: n.parentId, action: n.action });
    }
    return { mainlineLength: this.mainline.length - 1, branches };
  }

  /**
   * toJSON() の分岐を指し直して足す。本線の長さが違う・指せない手が混じる保存は、
   * 指せたところまで足して、足せなかった数を返す
   */
  restore(json: ReplayBranchesJson): { restored: number; skipped: number } {
    if (json.mainlineLength !== this.mainline.length - 1) {
      return { restored: 0, skipped: json.branches.length };
    }
    // 保存時の id → 今の id（作り直すと採番が変わりうる）
    const ids = new Map<string, string>();
    let restored = 0;
    let skipped = 0;
    for (const b of json.branches) {
      const parent = ids.get(b.parent) ?? (this.has(b.parent) ? b.parent : undefined);
      const result = parent ? this.play(parent, b.action as A) : { ok: false as const };
      if (result.ok && result.node) {
        ids.set(b.id, result.node.id);
        restored++;
      } else {
        skipped++;
      }
    }
    return { restored, skipped };
  }

  private add(
    parentId: string | null,
    action: A | null,
    state: S,
    mainline: boolean,
  ): ReplayNode<S, A> {
    const depth = parentId === null ? 0 : this.node(parentId).depth + 1;
    const id = mainline ? `n${depth}` : `b${++this.nextBranch}`;
    const node: ReplayNode<S, A> = { id, parentId, action, state, depth, mainline };
    this.nodes.set(id, node);
    if (parentId !== null) {
      const list = this.childIds.get(parentId) ?? [];
      list.push(id);
      this.childIds.set(parentId, list);
    }
    return node;
  }

  /** 開示されたサーバーシードを付ける（記録の局面には載っていないことがある） */
  private withSeed(state: S): S {
    const copy = jsonClone(state) as S & { prngSecret?: string };
    if (this.serverSeed !== undefined) copy.prngSecret = this.serverSeed;
    return copy;
  }

  /** 本番と同じ dispatch で 1 手進める。指せなければ null */
  private apply(state: S, action: A, builtin: boolean): S | null {
    this.engine.loadState(jsonClone(state), []);
    const ok = this.engine.dispatch(jsonClone(action), { builtin });
    return ok ? (jsonClone(this.engine.getState()) as S) : null;
  }
}

/** 同じ手かの判定用（キーの順序に依らない JSON）。playerId / timestamp は手の同一性に含めない */
export function actionKey(action: BaseGameAction): string {
  const {
    playerId: _p,
    timestamp: _t,
    ...rest
  } = action as BaseGameAction & {
    timestamp?: number;
  };
  void _p;
  void _t;
  return stableStringify(rest);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

/**
 * 局面・アクションの複製。Vue のリアクティブな Proxy（structuredClone できない）も受け取るので JSON で複製する
 * （局面・アクションはネットワークで送れる JSON のみで成り立つ契約）
 */
function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
