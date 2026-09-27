// packages/shared/ai/AIPlayer/MCTSPlayer.ts
//
// モンテカルロ木探索（UCT）。ルールセットの getLegalActions / reduce / checkWinCondition だけで動く。
// - 乱数を使うルールには探索用の乱数を渡す（乱数で決まる展開は 1 回分のサンプル）
// - 各ノードは「そのノードへの手を指したプレイヤー」から見た勝率を持つ（複数人でもそのまま使える）
// - 手番に複数人いる（同時手番）ときは、合法手を持つプレイヤーを 1 人ずつ進める近似で扱う
// - 反復回数（iterations）と思考時間（timeLimitMs）の早い方で打ち切る
import type { BaseGameState, BaseGameAction, GameRuleset, IGameRNG } from "@engine/sdk";
import type { AIMoveOptions, IAIPlayer } from "@engine/shared/ai/IAIPlayer";
import {
  chooseActor,
  createSearchRng,
  deadlineOf,
  outcomeFor,
  stepState,
} from "@engine/shared/ai/searchUtils";

export interface MCTSOptions {
  /** 反復回数の上限（既定 1000） */
  iterations?: number;
  /** 思考時間の上限（ms）。既定なし。重いゲームでは必ず指定する */
  timeLimitMs?: number;
  explorationConstant?: number; // C in UCB1
  /** ロールアウトの最大手数（既定 100）。超えたら引き分け扱い */
  maxRolloutDepth?: number;
  thinkDelayMs?: number;
  /** 探索用の乱数のシード（テスト用。既定はランダム） */
  seed?: number;
}

class MCTSNode<TState extends BaseGameState, TAction extends BaseGameAction> {
  public visits = 0;
  /** このノードへの手を指したプレイヤー（actedBy）から見た累計の結果 */
  public wins = 0;
  public children: MCTSNode<TState, TAction>[] = [];
  public parent: MCTSNode<TState, TAction> | null = null;

  public readonly state: TState;
  /** このノードへ来た手と、それを指したプレイヤー（ルートは null） */
  public readonly lastAction: TAction | null;
  public readonly actedBy: string | null;
  /** このノードで手を指すプレイヤーと、未展開の手 */
  public readonly actor: string | null;
  public unexpandedActions: TAction[];
  public readonly isTerminal: boolean;

  constructor(
    state: TState,
    ruleset: GameRuleset<TState, TAction>,
    lastAction: TAction | null = null,
    actedBy: string | null = null,
    /** ルート用: 手番と合法手を外から与える（AI 自身が、渡された合法手から選ぶ） */
    given?: { actor: string; actions: TAction[] },
  ) {
    this.state = state;
    this.lastAction = lastAction;
    this.actedBy = actedBy;
    const finished = !given && ruleset.checkWinCondition(state).isFinished;
    const choice = given ?? (finished ? null : chooseActor(ruleset, state));
    this.actor = choice?.actor ?? null;
    this.unexpandedActions = choice ? [...choice.actions] : [];
    // 終局、または誰も指せない局面は末端
    this.isTerminal = finished || choice === null;
  }

  public isFullyExpanded(): boolean {
    return this.unexpandedActions.length === 0;
  }

  public getBestChild(c: number): MCTSNode<TState, TAction> | null {
    let bestScore = -Infinity;
    let bestChild: MCTSNode<TState, TAction> | null = null;
    for (const node of this.children) {
      const exploitation = node.wins / node.visits;
      const exploration = c * Math.sqrt(Math.log(this.visits) / node.visits);
      const score = exploitation + exploration;
      if (score > bestScore) {
        bestScore = score;
        bestChild = node;
      }
    }
    return bestChild;
  }
}

/** ロールアウトの結果: 終局していれば GameResult、打ち切りなら null（全員引き分け扱い） */
type Outcome = { winnerIds?: string[]; isFinished: boolean } | null;

/**
 * モンテカルロ木探索 (MCTS) を用いたAIプレイヤー
 */
export class MCTSPlayer<
  TState extends BaseGameState,
  TAction extends BaseGameAction,
> implements IAIPlayer<TState, TAction> {
  public readonly name: string;
  public readonly playerId: string;
  private readonly ruleset: GameRuleset<TState, TAction>;
  private readonly iterations: number;
  private readonly timeLimitMs: number | undefined;
  private readonly explorationConstant: number;
  private readonly maxRolloutDepth: number;
  private readonly thinkDelayMs: number;
  private readonly rng: IGameRNG;

  constructor(
    playerId: string,
    ruleset: GameRuleset<TState, TAction>,
    options: MCTSOptions = {},
    name: string = "MCTSBot",
  ) {
    this.playerId = playerId;
    this.ruleset = ruleset;
    this.name = name;
    this.iterations = options.iterations ?? 1000;
    this.timeLimitMs = options.timeLimitMs;
    this.explorationConstant = options.explorationConstant ?? Math.sqrt(2);
    this.maxRolloutDepth = options.maxRolloutDepth ?? 100;
    this.thinkDelayMs = options.thinkDelayMs ?? 0;
    this.rng = createSearchRng(options.seed);
  }

  public async computeNextMove(
    state: TState,
    legalActions: TAction[],
    options: AIMoveOptions = {},
  ): Promise<TAction | null> {
    if (!legalActions || legalActions.length === 0) return null;

    if (this.thinkDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.thinkDelayMs));
    }
    // 1 手しかなければ探索しない
    if (legalActions.length === 1) return { ...legalActions[0], playerId: this.playerId };

    const expired = deadlineOf(options.timeLimitMs ?? this.timeLimitMs);
    const iterations = options.iterationLimit ?? this.iterations;

    // ルートは「自分が指す」局面として、渡された合法手から展開する
    const root = new MCTSNode<TState, TAction>(state, this.ruleset, null, null, {
      actor: this.playerId,
      actions: legalActions,
    });

    for (let i = 0; i < iterations; i++) {
      // 最低 1 回は回す（締切が極端に短くても手は返す）
      if (i > 0 && expired()) break;
      const node = this.select(root, expired);
      const outcome = this.simulate(node.state, expired);
      this.backpropagate(node, outcome);
    }

    // 最も訪問回数が多い子ノードを選ぶ。1 つも展開できなかったら渡された先頭の手
    let best: MCTSNode<TState, TAction> | null = null;
    for (const node of root.children) {
      if (!best || node.visits > best.visits) best = node;
    }
    const action = best?.lastAction ?? legalActions[0];
    return { ...action, playerId: this.playerId };
  }

  /** Selection & Expansion */
  private select(
    node: MCTSNode<TState, TAction>,
    expired: () => boolean,
  ): MCTSNode<TState, TAction> {
    let current = node;
    while (!current.isTerminal && !expired()) {
      if (!current.isFullyExpanded()) {
        const expanded = this.expand(current);
        if (expanded) return expanded;
        // 展開できる手が尽きた（すべて例外）なら、展開済みの子へ進む
        if (current.children.length === 0) return current;
        continue;
      }
      const next = current.getBestChild(this.explorationConstant);
      if (!next) break;
      current = next;
    }
    return current;
  }

  /** Expansion。未展開の手を 1 つ適用する。ルールが例外を投げた手は捨てて次を試す */
  private expand(node: MCTSNode<TState, TAction>): MCTSNode<TState, TAction> | null {
    const actedBy = node.actor ?? this.playerId;
    while (node.unexpandedActions.length > 0) {
      const index = Math.floor(this.rng.nextFloat() * node.unexpandedActions.length);
      const [action] = node.unexpandedActions.splice(index, 1);
      const next = stepState(this.ruleset, node.state, action, actedBy, this.rng);
      if (!next) continue;
      const child = new MCTSNode<TState, TAction>(next, this.ruleset, action, actedBy);
      child.parent = node;
      node.children.push(child);
      return child;
    }
    return null;
  }

  /** Simulation (Rollout)。ランダムに指して終局まで進める */
  private simulate(state: TState, expired: () => boolean): Outcome {
    let current = state;
    for (let depth = 0; depth < this.maxRolloutDepth; depth++) {
      const result = this.ruleset.checkWinCondition(current);
      if (result.isFinished) return result;
      if (expired()) return null;

      const choice = chooseActor(this.ruleset, current);
      if (!choice) return null;
      const action = choice.actions[Math.floor(this.rng.nextFloat() * choice.actions.length)];
      const next = stepState(this.ruleset, current, action, choice.actor, this.rng);
      if (!next) return null;
      current = next;
    }
    return null;
  }

  /** Backpropagation。各ノードに「そのノードへの手を指したプレイヤー」から見た結果を足す */
  private backpropagate(node: MCTSNode<TState, TAction>, outcome: Outcome): void {
    let current: MCTSNode<TState, TAction> | null = node;
    while (current) {
      current.visits++;
      const player = current.actedBy ?? this.playerId;
      current.wins += outcome ? outcomeFor(outcome, player) : 0.5;
      current = current.parent;
    }
  }
}
