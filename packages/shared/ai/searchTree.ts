// packages/shared/ai/searchTree.ts
//
// MCTS / ISMCTS の共通の中核（開ループのモンテカルロ木探索）。
//
// - 局面は木に持たせず、反復ごとにルートの局面（sample()。ISMCTS なら決定化した局面）から手を適用し直す。
//   ルールの中の乱数（山札・ダイス）は反復ごとに引き直されるので、偶然の結果を 1 回分に固定して読むことがない
// - 木のノードは「そのノードで手を出す人（movers）」と、人ごとの手の統計を持つ。統計は手で共有するので、
//   決定化・乱数をまたいで溜まる（反復ごとに合法手が変わってもよい。UCB の探索項には「合法だった回数」を使う）
// - **同時手番**（activePlayers のうち合法手を持つ人が複数いる局面）では、全員が自分の統計だけで手を選び、
//   そろってから順に適用する（decoupled UCT）。木の中で、後の人が先の人の手を見て選ぶことはない。
//   手番が 1 人の局面では、ふつうの UCT と同じ
// - 各人の統計には、その人から見た結果（勝ち 1 / 引き分け 0.5 / 負け 0）を足す（複数人でもそのまま使える）
// - 反復回数（iterations）と思考時間（締切）の早い方で打ち切る
import type { BaseGameAction, BaseGameState, GameRuleset, IGameRNG } from "@engine/sdk";
import { chooseActor, outcomeFor, stepState } from "@engine/shared/ai/searchUtils";

/** プレイヤー ID → 評価値（勝ち 1 / 引き分け 0.5 / 負け 0） */
export type Evaluation = (playerId: string) => number;
const DRAW: Evaluation = () => 0.5;

/** ネストしたオブジェクトもキー順を正規化した文字列（手の同一視に使う） */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const entries = Object.keys(obj)
      .sort()
      .filter((k) => obj[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** 手の同一視: 中身だけ（誰が・いつは見ない） */
const actionKey = (action: BaseGameAction): string => {
  const { timestamp: _t, playerId: _p, ...rest } = action;
  return stableStringify(rest);
};

interface ActionStat<TAction> {
  action: TAction;
  visits: number;
  /** その手を選んだ人から見た累計の結果 */
  wins: number;
  /** その手が合法だった回数（UCB の探索項に使う） */
  availability: number;
}

class SearchNode<TAction extends BaseGameAction> {
  public visits = 0;
  /** 手を出す人 → 手 → 統計 */
  public readonly stats = new Map<string, Map<string, ActionStat<TAction>>>();
  /** 選んだ手の組 → 子 */
  public readonly children = new Map<string, SearchNode<TAction>>();

  public statsOf(actor: string): Map<string, ActionStat<TAction>> {
    let m = this.stats.get(actor);
    if (!m) {
      m = new Map();
      this.stats.set(actor, m);
    }
    return m;
  }
}

/** ある局面で手を出す人と、その合法手 */
interface Mover<TAction> {
  actor: string;
  actions: TAction[];
}

/**
 * その局面で手を出す人。activePlayers のうち合法手を持つ人全員（複数なら同時手番）。
 * 合法手を持つ人がいなければ空
 */
export function moversOf<TState extends BaseGameState, TAction extends BaseGameAction>(
  ruleset: GameRuleset<TState, TAction>,
  state: TState,
): Mover<TAction>[] {
  const movers: Mover<TAction>[] = [];
  for (const actor of state.activePlayers ?? []) {
    let actions: TAction[];
    try {
      actions = ruleset.getLegalActions(state, actor);
    } catch {
      continue;
    }
    if (actions.length > 0) movers.push({ actor, actions });
  }
  return movers;
}

export interface SearchParams<TState extends BaseGameState, TAction extends BaseGameAction> {
  ruleset: GameRuleset<TState, TAction>;
  /** 探索する AI */
  playerId: string;
  /** ルートで AI が選べる手（ホストが渡した合法手） */
  rootActions: TAction[];
  /** 反復ごとのルートの局面（MCTS は同じ局面、ISMCTS は決定化した局面）。null なら打ち切る */
  sample: () => TState | null;
  rng: IGameRNG;
  iterations: number;
  expired: () => boolean;
  explorationConstant: number;
  maxRolloutDepth: number;
  /** ロールアウトが深さの上限で止まったときの評価値（無ければ全員 0.5） */
  evaluateCutoff?: (state: TState) => Record<string, number>;
}

export interface SearchResult<TAction> {
  /** ルートで最も多く選ばれた AI の手（1 回も回らなければ null） */
  best: TAction | null;
  iterations: number;
  /** ルートでの AI の手ごとの訪問回数（診断・テスト用） */
  rootVisits: { action: TAction; visits: number; value: number }[];
}

/** 開ループのモンテカルロ木探索を回し、AI の手を決める */
export function runSearch<TState extends BaseGameState, TAction extends BaseGameAction>(
  params: SearchParams<TState, TAction>,
): SearchResult<TAction> {
  const { ruleset, playerId, rootActions, rng, expired } = params;
  const root = new SearchNode<TAction>();

  /** ルートで手を出す人: AI（渡された合法手）と、同じ局面で同時に手を出す他の人 */
  const rootMovers = (state: TState): Mover<TAction>[] => [
    { actor: playerId, actions: rootActions },
    ...moversOf(ruleset, state).filter((m) => m.actor !== playerId),
  ];

  /** 1 人分の手を選ぶ。まだ選んでいない合法手があればそれを（展開）、無ければ UCB1 */
  const choose = (
    node: SearchNode<TAction>,
    mover: Mover<TAction>,
  ): { stat: ActionStat<TAction>; expanded: boolean } => {
    const stats = node.statsOf(mover.actor);
    const untried: TAction[] = [];
    let best: ActionStat<TAction> | null = null;
    let bestScore = -Infinity;
    for (const action of mover.actions) {
      const stat = stats.get(actionKey(action));
      if (!stat) {
        untried.push(action);
        continue;
      }
      stat.availability++;
    }
    if (untried.length > 0) {
      const action = untried[Math.floor(rng.nextFloat() * untried.length)]!;
      const stat: ActionStat<TAction> = { action, visits: 0, wins: 0, availability: 1 };
      stats.set(actionKey(action), stat);
      return { stat, expanded: true };
    }
    for (const action of mover.actions) {
      const stat = stats.get(actionKey(action))!;
      const score =
        stat.visits === 0
          ? Infinity
          : stat.wins / stat.visits +
            params.explorationConstant * Math.sqrt(Math.log(stat.availability) / stat.visits);
      if (score > bestScore) {
        bestScore = score;
        best = stat;
      }
    }
    return { stat: best!, expanded: false };
  };

  /** ロールアウト。ランダムに指して終局まで進める */
  const simulate = (start: TState): Evaluation => {
    let current = start;
    for (let depth = 0; depth < params.maxRolloutDepth; depth++) {
      const result = ruleset.checkWinCondition(current);
      if (result.isFinished) return (id) => outcomeFor(result, id, ruleset.scoreRange);
      if (expired()) break;
      const choice = chooseActor(ruleset, current);
      if (!choice) return DRAW;
      const action = choice.actions[Math.floor(rng.nextFloat() * choice.actions.length)]!;
      const next = stepState(ruleset, current, action, choice.actor, rng);
      if (!next) return DRAW;
      current = next;
    }
    if (!params.evaluateCutoff) return DRAW;
    const scores = params.evaluateCutoff(current);
    return (id) => scores[id] ?? 0.5;
  };

  let done = 0;
  for (; done < params.iterations; done++) {
    // 最低 1 回は回す（締切が極端に短くても手は返す）
    if (done > 0 && expired()) break;
    let state: TState | null;
    try {
      state = params.sample();
    } catch {
      break;
    }
    if (!state) break;

    // Selection / Expansion。選んだ手を path に残し、後で各人の統計に結果を足す
    const path: {
      node: SearchNode<TAction>;
      chosen: { actor: string; stat: ActionStat<TAction> }[];
    }[] = [];
    let node = root;
    let atRoot = true;
    while (!expired()) {
      if (!atRoot && ruleset.checkWinCondition(state).isFinished) break;
      const movers = atRoot ? rootMovers(state) : moversOf(ruleset, state);
      atRoot = false;
      if (movers.length === 0) break;

      // 同時手番でも、各人は他の人の手を見ずに、自分の統計だけで選ぶ
      const chosen = movers.map((mover) => ({ actor: mover.actor, ...choose(node, mover) }));
      // 選んだ手を順に適用する。前の人の手で指せなくなった手は飛ばす（その人は次の局面で選び直す）
      let next: TState = state;
      let failed = false;
      for (const [index, { actor, stat }] of chosen.entries()) {
        if (index > 0 && !ruleset.isValidAction(next, { ...stat.action, playerId: actor }))
          continue;
        const stepped = stepState(ruleset, next, stat.action, actor, rng);
        if (!stepped) {
          failed = true;
          break;
        }
        next = stepped;
      }
      path.push({ node, chosen: chosen.map(({ actor, stat }) => ({ actor, stat })) });
      if (failed) break;

      const key = chosen.map(({ actor, stat }) => `${actor}|${actionKey(stat.action)}`).join("&");
      let child = node.children.get(key);
      if (!child) {
        child = new SearchNode<TAction>();
        node.children.set(key, child);
      }
      node = child;
      state = next;
      // 新しい手を試した段で止め、そこからロールアウトする（1 反復につき 1 段だけ木を広げる）
      if (chosen.some((c) => c.expanded)) break;
    }

    const evaluate = simulate(state);
    root.visits++;
    for (const step of path) {
      if (step.node !== root) step.node.visits++;
      for (const { actor, stat } of step.chosen) {
        stat.visits++;
        stat.wins += evaluate(actor);
      }
    }
  }

  const mine = root.statsOf(playerId);
  const rootVisits = rootActions.map((action) => {
    const stat = mine.get(actionKey(action));
    return {
      action,
      visits: stat?.visits ?? 0,
      value: stat && stat.visits ? stat.wins / stat.visits : 0,
    };
  });
  let best: TAction | null = null;
  let bestVisits = 0;
  for (const { action, visits } of rootVisits) {
    if (visits > bestVisits) {
      bestVisits = visits;
      best = action;
    }
  }
  return { best, iterations: done, rootVisits };
}
