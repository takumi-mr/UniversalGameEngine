// packages/shared/ai/AIPlayer/MCTSPlayer.ts
//
// モンテカルロ木探索（UCT）。見えない情報が無い局面（完全な状態を読んでよい局面）向け。
// 探索の中身は ISMCTS と共通の開ループの木（searchTree.ts）で、決定化をせず同じ局面から毎回読み直す:
// - ルールの中の乱数（山札・ダイス）は反復ごとに引き直す（偶然の結果を 1 回分に固定して読まない）
// - 同時手番（手番に合法手を持つ人が複数）では、全員が互いの手を見ずに選ぶものとして読む（decoupled UCT）
// - 各人の統計にはその人から見た結果を足す（複数人でもそのまま使える）。勝敗は winnerIds
// - 反復回数（iterations）と思考時間（timeLimitMs）の早い方で打ち切る
import type { BaseGameState, BaseGameAction, GameRuleset, IGameRNG } from "@engine/sdk";
import type {
  AIDiagnosticValue,
  AIMoveOptions,
  IAIPlayer,
  MoveEvaluation,
} from "@engine/shared/ai/IAIPlayer";
import { createSearchRng, deadlineOf } from "@engine/shared/ai/searchUtils";
import { runSearch, type SearchResult } from "@engine/shared/ai/searchTree";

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
  private lastIterations = 0;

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

    const result = this.search(state, legalActions, options);
    this.lastIterations = result.iterations;
    // 最も訪問回数が多い手。1 つも展開できなかったら渡された先頭の手
    const action = result.best ?? legalActions[0]!;
    return { ...action, playerId: this.playerId };
  }

  /** 局面の全合法手の評価（1 手しかなくても探索する） */
  public async analyzeMoves(
    state: TState,
    legalActions: TAction[],
    options: AIMoveOptions = {},
  ): Promise<MoveEvaluation<TAction>[]> {
    if (!legalActions || legalActions.length === 0) return [];
    return this.search(state, legalActions, options).rootVisits;
  }

  private search(
    state: TState,
    legalActions: TAction[],
    options: AIMoveOptions,
  ): SearchResult<TAction> {
    return runSearch({
      ruleset: this.ruleset,
      playerId: this.playerId,
      rootActions: legalActions,
      // 完全な状態をそのまま、毎回ルートから読み直す（reduce は state を書き換えない）
      sample: () => state,
      rng: this.rng,
      iterations: options.iterationLimit ?? this.iterations,
      expired: deadlineOf(options.timeLimitMs ?? this.timeLimitMs),
      explorationConstant: this.explorationConstant,
      maxRolloutDepth: this.maxRolloutDepth,
    });
  }

  public getDiagnostics?(): Record<string, AIDiagnosticValue> {
    return { type: "MCTS", iterations: this.iterations, lastIterations: this.lastIterations };
  }
}
