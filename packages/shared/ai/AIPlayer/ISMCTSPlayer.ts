// packages/shared/ai/AIPlayer/ISMCTSPlayer.ts
//
// 情報集合モンテカルロ木探索（SO-ISMCTS）。相手の手札・伏せた手など、見えない情報があるゲーム向け。
// 反復ごとに、マスク済みの状態を決定化（IAIStateDeterminizer）で「ありうる完全な状態」に埋めてから読む。
// 探索の中身は MCTS と共通の開ループの木（searchTree.ts）:
// - 木の統計は手で共有するので、決定化をまたいで溜まる（決定化ごとに合法手が変わってもよい）
// - ルールの中の乱数は反復ごとに引き直す（決定化にも同じ探索用の乱数を使う）
// - 同時手番（手番に合法手を持つ人が複数）では、全員が互いの手を見ずに選ぶものとして読む（decoupled UCT）。
//   もう伏せて出した人の手は、決定化で埋めた値として読む
// - 各人の統計にはその人から見た結果を足す（複数人可）。反復回数と思考時間の早い方で打ち切る
import type {
  BaseGameState,
  BaseGameAction,
  GameRuleset,
  IAIStateDeterminizer,
  IGameRNG,
} from "@engine/sdk";
import type {
  IAIPlayer,
  AIDiagnosticValue,
  AIMoveOptions,
  MoveEvaluation,
} from "@engine/shared/ai/IAIPlayer";
import type { MCTSOptions } from "@engine/shared/ai/AIPlayer/MCTSPlayer";
import { createSearchRng, deadlineOf } from "@engine/shared/ai/searchUtils";
import { runSearch, type SearchResult } from "@engine/shared/ai/searchTree";

export interface ISMCTSOptions<TState extends BaseGameState = BaseGameState> extends MCTSOptions {
  // ロールアウトが深さ上限で打ち切られたときの各プレイヤーの評価値 (0..1)。未指定なら全員 0.5（引き分け扱い）
  evaluateCutoff?: (state: TState) => Record<string, number>;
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
    this.maxRolloutDepth = options.maxRolloutDepth ?? 100;
    this.thinkDelayMs = options.thinkDelayMs ?? 0;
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

    const result = this.search(maskedState, legalActions, options);
    this.lastIterations = result.iterations;

    // 渡された合法手の中から、最も訪問回数が多い手（＝期待値・安定感が最も高い手）を選ぶ
    const action =
      result.best ?? legalActions[Math.floor(this.rng.nextFloat() * legalActions.length)]!;
    return { ...action, playerId: this.playerId };
  }

  /** 局面の全合法手の評価（マスク済みの状態を決定化して読む。1 手しかなくても探索する） */
  public async analyzeMoves(
    maskedState: TState,
    legalActions: TAction[],
    options: AIMoveOptions = {},
  ): Promise<MoveEvaluation<TAction>[]> {
    if (!legalActions || legalActions.length === 0) return [];
    return this.search(maskedState, legalActions, options).rootVisits;
  }

  private search(
    maskedState: TState,
    legalActions: TAction[],
    options: AIMoveOptions,
  ): SearchResult<TAction> {
    return runSearch({
      ruleset: this.ruleset,
      playerId: this.playerId,
      rootActions: legalActions,
      // 反復ごとに、「もし見えない部分がこうだったら」という完全状態をサンプリングする
      sample: () => this.determinizer.determinize(maskedState, this.playerId, this.rng),
      rng: this.rng,
      iterations: options.iterationLimit ?? this.iterations,
      expired: deadlineOf(options.timeLimitMs ?? this.timeLimitMs),
      explorationConstant: this.explorationConstant,
      maxRolloutDepth: this.maxRolloutDepth,
      evaluateCutoff: this.evaluateCutoff,
    });
  }

  public getDiagnostics?(): Record<string, AIDiagnosticValue> {
    return {
      type: "InformationSetMCTS",
      iterations: this.iterations,
      lastIterations: this.lastIterations,
    };
  }
}
