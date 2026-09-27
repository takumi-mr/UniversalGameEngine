// packages/shared/ai/AIPlayer/ISMCTSPlayer.ts
//
// 情報集合モンテカルロ木探索（SO-ISMCTS）。相手の手札・山札など見えない情報があるゲーム向け。
// 反復ごとに、マスク済みの状態を決定化（IAIStateDeterminizer）で「ありうる完全な状態」に埋めてから、
// その状態で合法な手だけを使って木を辿る。木のノードは「手」で共有するので、決定化をまたいで統計が溜まる。
// MCTSPlayer と同じく、ルールセットの getLegalActions / reduce / checkWinCondition だけで動く:
// - 乱数を使うルールには探索用の乱数を渡す（決定化にも同じ乱数を使う）
// - 勝敗は winnerIds、各ノードは「そのノードへの手を指したプレイヤー」から見た結果を持つ（複数人可）
// - 手番のうち合法手を持つプレイヤーを 1 人ずつ進める（同時手番は近似）
// - 反復回数（iterations）と思考時間（timeLimitMs）の早い方で打ち切る
import type {
  BaseGameState,
  BaseGameAction,
  GameRuleset,
  IAIStateDeterminizer,
  IGameRNG,
} from "@engine/sdk";
import type { IAIPlayer, AIDiagnosticValue, AIMoveOptions } from "@engine/shared/ai/IAIPlayer";
import type { MCTSOptions } from "@engine/shared/ai/AIPlayer/MCTSPlayer";
import {
  chooseActor,
  createSearchRng,
  deadlineOf,
  outcomeFor,
  stepState,
} from "@engine/shared/ai/searchUtils";

export interface ISMCTSOptions<TState extends BaseGameState = BaseGameState> extends MCTSOptions {
  // ロールアウトが深さ上限で打ち切られたときの各プレイヤーの評価値 (0..1)。未指定なら全員 0.5（引き分け扱い）
  evaluateCutoff?: (state: TState) => Record<string, number>;
}

// ネストしたオブジェクトも含めてキー順を正規化する（JSON.stringify の配列 replacer はネスト先のキーを落とすため使わない）
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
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

/** 手の同一視: 誰の手か + 中身（timestamp は無視） */
function hashAction(actor: string, action: BaseGameAction): string {
  const { timestamp: _timestamp, playerId: _playerId, ...rest } = action;
  return `${actor}|${stableStringify(rest)}`;
}

type Evaluation = (playerId: string) => number;

const DRAW: Evaluation = () => 0.5;

class ISMCTSNode<TAction extends BaseGameAction> {
  public visits = 0;
  public wins = 0;
  // この手が「選択肢として合法だった」回数。決定化ごとに合法手が変わるため、UCB の探索項にはこれを使う
  public availability = 0;
  public readonly children = new Map<string, ISMCTSNode<TAction>>();
  public readonly parent: ISMCTSNode<TAction> | null;
  public readonly action: TAction | null;
  /** このノードへの手を指したプレイヤー（root は null） */
  public readonly actedBy: string | null;

  constructor(
    parent: ISMCTSNode<TAction> | null = null,
    action: TAction | null = null,
    actedBy: string | null = null,
  ) {
    this.parent = parent;
    this.action = action;
    this.actedBy = actedBy;
  }

  public getChild(actor: string, action: TAction): ISMCTSNode<TAction> | undefined {
    return this.children.get(hashAction(actor, action));
  }

  public addChild(actor: string, action: TAction): ISMCTSNode<TAction> {
    const node = new ISMCTSNode(this, action, actor);
    this.children.set(hashAction(actor, action), node);
    return node;
  }
}

export class InformationSetMCTSPlayer<
  TState extends BaseGameState,
  TAction extends BaseGameAction,
> implements IAIPlayer<TState, TAction> {
  public readonly playerId: string;
  public readonly name: string;
  private readonly ruleset: GameRuleset<TState, TAction>;
  private readonly determinizer: IAIStateDeterminizer<TState>;
  private readonly iterations: number;
  private readonly timeLimitMs: number | undefined;
  private readonly explorationConstant: number;
  private readonly thinkDelayMs: number;
  private readonly maxRolloutDepth: number;
  private readonly evaluateCutoff?: (state: TState) => Record<string, number>;
  private readonly rng: IGameRNG;
  private lastIterations = 0;

  constructor(
    playerId: string,
    ruleset: GameRuleset<TState, TAction>,
    determinizer: IAIStateDeterminizer<TState>,
    options: ISMCTSOptions<TState> = {},
    name: string = "ISMCTSBot",
  ) {
    this.playerId = playerId;
    this.ruleset = ruleset;
    this.determinizer = determinizer;
    this.name = name;
    this.iterations = options.iterations ?? 1000;
    this.timeLimitMs = options.timeLimitMs;
    this.explorationConstant = options.explorationConstant ?? Math.sqrt(2);
    this.thinkDelayMs = options.thinkDelayMs ?? 0;
    this.maxRolloutDepth = options.maxRolloutDepth ?? 100;
    this.evaluateCutoff = options.evaluateCutoff;
    this.rng = createSearchRng(options.seed);
  }

  /**
   * @param maskedState AI 視点でマスクされた状態（engine.getMaskedState）。決定化で埋めてから読む
   * @param legalActions 自分の合法手（ルートではこの中から選ぶ）
   */
  public async computeNextMove(
    maskedState: TState,
    legalActions: TAction[],
    options: AIMoveOptions = {},
  ): Promise<TAction | null> {
    if (!legalActions || legalActions.length === 0) return null;

    if (this.thinkDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.thinkDelayMs));
    }
    if (legalActions.length === 1) return { ...legalActions[0], playerId: this.playerId };

    const expired = deadlineOf(options.timeLimitMs ?? this.timeLimitMs);
    const iterations = options.iterationLimit ?? this.iterations;
    const root = new ISMCTSNode<TAction>();

    let done = 0;
    for (; done < iterations; done++) {
      // 最低 1 回は回す（締切が極端に短くても手は返す）
      if (done > 0 && expired()) break;
      // 反復ごとに、「もし相手の手札がこうだったら」という完全状態をサンプリングする
      let determinized: TState;
      try {
        determinized = this.determinizer.determinize(maskedState, this.playerId, this.rng);
      } catch {
        break;
      }
      const { node, state } = this.selectAndExpand(root, determinized, legalActions, expired);
      this.backpropagate(node, this.simulate(state, expired));
    }
    this.lastIterations = done;

    // 渡された合法手の中から、最も訪問回数が多い手（＝期待値・安定感が最も高い手）を選ぶ
    let best: TAction | null = null;
    let bestVisits = -1;
    for (const action of legalActions) {
      const child = root.getChild(this.playerId, action);
      if (child && child.visits > bestVisits) {
        bestVisits = child.visits;
        best = action;
      }
    }
    const action = best ?? legalActions[Math.floor(this.rng.nextFloat() * legalActions.length)];
    return { ...action, playerId: this.playerId };
  }

  private selectAndExpand(
    root: ISMCTSNode<TAction>,
    initialState: TState,
    rootActions: TAction[],
    expired: () => boolean,
  ): { node: ISMCTSNode<TAction>; state: TState } {
    let current = root;
    let state = initialState;
    let atRoot = true;

    while (!expired()) {
      // ルートは自分が、渡された合法手から選ぶ。それ以降は決定化した状態での手番と合法手
      let actor: string;
      let actions: TAction[];
      if (atRoot) {
        actor = this.playerId;
        actions = rootActions;
        atRoot = false;
      } else {
        if (this.ruleset.checkWinCondition(state).isFinished) break;
        const choice = chooseActor(this.ruleset, state);
        if (!choice) break;
        ({ actor, actions } = choice);
      }

      const untried = actions.filter((a) => !current.getChild(actor, a));
      if (untried.length > 0) {
        // Expansion。ルールが例外を投げる手は飛ばす
        while (untried.length > 0) {
          const [action] = untried.splice(Math.floor(this.rng.nextFloat() * untried.length), 1);
          const next = stepState(this.ruleset, state, action, actor, this.rng);
          if (!next) continue;
          const child = current.addChild(actor, action);
          child.availability++;
          return { node: child, state: next };
        }
      }

      // Selection (UCB1) - この決定化状態で合法な子だけを候補にする
      let bestScore = -Infinity;
      let bestAction: TAction | null = null;
      let bestChild: ISMCTSNode<TAction> | null = null;
      for (const action of actions) {
        const child = current.getChild(actor, action);
        if (!child) continue;
        child.availability++;
        const exploitation = child.wins / child.visits;
        const exploration =
          this.explorationConstant * Math.sqrt(Math.log(child.availability) / child.visits);
        if (exploitation + exploration > bestScore) {
          bestScore = exploitation + exploration;
          bestAction = action;
          bestChild = child;
        }
      }
      if (!bestChild || !bestAction) break;
      const next = stepState(this.ruleset, state, bestAction, actor, this.rng);
      if (!next) break;
      current = bestChild;
      state = next;
    }
    return { node: current, state };
  }

  /** Rollout。プレイヤーID → 評価値 (勝ち=1, 引き分け=0.5, 負け=0) の関数を返す */
  private simulate(state: TState, expired: () => boolean): Evaluation {
    let current = state;
    for (let depth = 0; depth < this.maxRolloutDepth; depth++) {
      const result = this.ruleset.checkWinCondition(current);
      if (result.isFinished) return (playerId) => outcomeFor(result, playerId);
      if (expired()) break;

      const choice = chooseActor(this.ruleset, current);
      if (!choice) return DRAW;
      const action = choice.actions[Math.floor(this.rng.nextFloat() * choice.actions.length)];
      const next = stepState(this.ruleset, current, action, choice.actor, this.rng);
      if (!next) return DRAW;
      current = next;
    }

    if (!this.evaluateCutoff) return DRAW;
    const scores = this.evaluateCutoff(current);
    return (playerId) => scores[playerId] ?? 0.5;
  }

  private backpropagate(node: ISMCTSNode<TAction>, evaluate: Evaluation): void {
    let current: ISMCTSNode<TAction> | null = node;
    while (current) {
      current.visits++;
      // そのノードに向かう手を打ったプレイヤー視点の評価値を加算する（root は自分視点）
      current.wins += evaluate(current.actedBy ?? this.playerId);
      current = current.parent;
    }
  }

  public getDiagnostics?(): Record<string, AIDiagnosticValue> {
    return {
      type: "InformationSetMCTS",
      iterations: this.iterations,
      lastIterations: this.lastIterations,
    };
  }
}
