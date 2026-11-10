// packages/shared/ai/AIPlayer/MinimaxPlayer.ts
//
// Minimax（Alpha-Beta 枝刈り、反復深化）。ルールセットの getLegalActions / reduce / checkWinCondition だけで動く。
// - 勝敗は GameResult.winnerIds で判定する。早く勝つ手・遅く負ける手ほど高く評価する
// - 自分以外のプレイヤーはすべて自分に不利な手を選ぶとみなす（paranoid。2 人以上で同じ扱い）
// - 手番に複数人いる（同時手番）ときは、合法手を持つプレイヤーを 1 人ずつ進める近似で扱う
// - 乱数を使うルールには探索用の乱数を渡す（乱数で決まる展開は 1 回分のサンプル）
// - 深さ 1 から順に深くし、思考時間（timeLimitMs）を過ぎたら直前に読み切った深さの最善手を返す
import type { BaseGameState, BaseGameAction, GameRuleset, IGameRNG } from "@engine/sdk";
import type { AIMoveOptions, IAIPlayer } from "@engine/shared/ai/IAIPlayer";
import {
  chooseActor,
  createSearchRng,
  deadlineOf,
  outcomeFor,
  stepState,
} from "@engine/shared/ai/searchUtils";

/**
 * 終局していない局面の評価関数の型（終局の評価は winnerIds からエンジンが行う）
 * @param state 評価対象の状態
 * @param playerId AI自身のプレイヤーID。このプレイヤーにとって有利なほど高い値を返す必要がある。
 *   勝ち・負けの評価（±WIN_SCORE）より十分小さい範囲（おおむね ±1000 以内）で返すこと
 */
export type EvaluationFunction<TState extends BaseGameState> = (
  state: TState,
  playerId: string,
) => number;

export interface MinimaxOptions<TState extends BaseGameState> {
  /** 読む深さの上限（既定 3） */
  maxDepth?: number;
  /** 思考時間の上限（ms）。既定なし。重いゲームでは必ず指定する */
  timeLimitMs?: number;
  /** 終局していない局面の評価（既定は 0 = 分からない） */
  evaluationFunction?: EvaluationFunction<TState>;
  thinkDelayMs?: number;
  /** 探索用の乱数のシード（テスト用。既定はランダム） */
  seed?: number;
}

/** 勝ち・負けの評価の大きさ。評価関数の値はこれより十分小さくする */
export const WIN_SCORE = 1_000_000;

/** 締切を過ぎたことを探索の奥から知らせる */
class SearchTimeout extends Error {}

export class MinimaxPlayer<
  TState extends BaseGameState,
  TAction extends BaseGameAction,
> implements IAIPlayer<TState, TAction> {
  public readonly name: string;
  public readonly playerId: string;
  private readonly ruleset: GameRuleset<TState, TAction>;
  private readonly maxDepth: number;
  private readonly timeLimitMs: number | undefined;
  private readonly evaluationFunction: EvaluationFunction<TState>;
  private readonly thinkDelayMs: number;
  private readonly rng: IGameRNG;
  private expired: () => boolean = () => false;

  constructor(
    playerId: string,
    ruleset: GameRuleset<TState, TAction>,
    options: MinimaxOptions<TState> = {},
    name: string = "MinimaxBot",
  ) {
    this.playerId = playerId;
    this.ruleset = ruleset;
    this.name = name;
    this.maxDepth = Math.max(1, options.maxDepth ?? 3);
    this.timeLimitMs = options.timeLimitMs;
    this.thinkDelayMs = options.thinkDelayMs ?? 0;
    this.evaluationFunction = options.evaluationFunction ?? (() => 0);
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
    if (legalActions.length === 1) return { ...legalActions[0], playerId: this.playerId };

    this.expired = deadlineOf(options.timeLimitMs ?? this.timeLimitMs);

    // 反復深化: 読み切れた一番深い結果を採用する。前の深さの最善手から調べると枝刈りが効く
    let order = [...legalActions];
    let best: TAction = legalActions[0];
    for (let depth = 1; depth <= this.maxDepth; depth++) {
      const partial = { action: null as TAction | null };
      try {
        best = this.searchRoot(state, order, depth, partial);
      } catch (err) {
        if (!(err instanceof SearchTimeout)) throw err;
        // 深さ 1 すら読み切れなかったときは、途中までで一番良かった手を使う
        if (depth === 1 && partial.action) best = partial.action;
        break;
      }
      order = [best, ...order.filter((a) => a !== best)];
      if (this.expired()) break;
    }
    return { ...best, playerId: this.playerId };
  }

  /** ルート: 自分の合法手をそれぞれ読み、評価が最大の手を返す */
  private searchRoot(
    state: TState,
    actions: TAction[],
    depth: number,
    partial: { action: TAction | null },
  ): TAction {
    let bestAction: TAction | null = null;
    let bestValue = -Infinity;
    let alpha = -Infinity;
    for (const action of actions) {
      const next = stepState(this.ruleset, state, action, this.playerId, this.rng);
      if (!next) continue;
      const value = this.minimax(next, depth - 1, alpha, Infinity);
      if (value > bestValue) {
        bestValue = value;
        bestAction = action;
        partial.action = action;
      }
      alpha = Math.max(alpha, bestValue);
    }
    return bestAction ?? actions[0];
  }

  /** 局面の評価。終局なら winnerIds から（早い勝ち・遅い負けほど良い）、それ以外は評価関数 */
  private evaluate(state: TState, depthLeft: number): number {
    const result = this.ruleset.checkWinCondition(state);
    if (result.isFinished) {
      // 0〜1 の結果を -WIN_SCORE〜WIN_SCORE にする（勝ち・負けは、早い勝ち・遅い負けほど良い。利得があれば大きさも反映する）
      const outcome = outcomeFor(result, this.playerId, this.ruleset.scoreRange);
      const speed = outcome > 0.5 ? depthLeft : outcome < 0.5 ? -depthLeft : 0;
      return (2 * outcome - 1) * WIN_SCORE + speed;
    }
    return this.evaluationFunction(state, this.playerId);
  }

  /** アルファ・ベータ法による探索 */
  private minimax(state: TState, depth: number, alpha: number, beta: number): number {
    if (this.expired()) throw new SearchTimeout();

    if (depth <= 0 || this.ruleset.checkWinCondition(state).isFinished) {
      return this.evaluate(state, depth);
    }
    const choice = chooseActor(this.ruleset, state, this.playerId);
    // 誰も指せない局面はそれ以上読めないので、その場で評価する
    if (!choice) return this.evaluate(state, depth);

    const maximizing = choice.actor === this.playerId;
    let value = maximizing ? -Infinity : Infinity;
    let searched = false;
    for (const action of choice.actions) {
      const next = stepState(this.ruleset, state, action, choice.actor, this.rng);
      if (!next) continue;
      searched = true;
      const v = this.minimax(next, depth - 1, alpha, beta);
      if (maximizing) {
        value = Math.max(value, v);
        alpha = Math.max(alpha, v);
      } else {
        value = Math.min(value, v);
        beta = Math.min(beta, v);
      }
      if (beta <= alpha) break;
    }
    return searched ? value : this.evaluate(state, depth);
  }
}
