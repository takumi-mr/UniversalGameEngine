// packages/shared/ai/AIPlayer/DeterminizedPlayer.ts
//
// PIMC（Perfect Information Monte Carlo）: 見えない情報を決定化で埋めた状態を何通りか作り、
// それぞれを完全情報の探索 AI（Minimax など）で読んで、最も多く選ばれた手を指す。
// 完全情報の探索 AI を、見えない情報を覗かずに使うためのラッパー。
import type { BaseGameAction, BaseGameState, IAIStateDeterminizer, IGameRNG } from "@engine/sdk";
import type { AIMoveOptions, IAIPlayer } from "@engine/shared/ai/IAIPlayer";
import { createSearchRng, deadlineOf } from "@engine/shared/ai/searchUtils";

export interface DeterminizedPlayerOptions {
  /** 決定化の数（既定 8） */
  samples?: number;
  /** 思考時間の上限（ms）。決定化ごとに均等に割り振る */
  timeLimitMs?: number;
  /** 探索用の乱数のシード（テスト用） */
  seed?: number;
}

export class DeterminizedPlayer<
  TState extends BaseGameState,
  TAction extends BaseGameAction,
> implements IAIPlayer<TState, TAction> {
  public readonly playerId: string;
  public readonly name: string;
  private readonly inner: IAIPlayer<TState, TAction>;
  private readonly determinizer: IAIStateDeterminizer<TState>;
  private readonly samples: number;
  private readonly timeLimitMs: number | undefined;
  private readonly rng: IGameRNG;

  /**
   * @param inner 決定化した（完全情報の）状態を読む AI。computeNextMove に思考時間を渡すので、それを守ること
   */
  constructor(
    inner: IAIPlayer<TState, TAction>,
    determinizer: IAIStateDeterminizer<TState>,
    options: DeterminizedPlayerOptions = {},
    name = `PIMC(${inner.name})`,
  ) {
    this.inner = inner;
    this.playerId = inner.playerId;
    this.determinizer = determinizer;
    this.samples = Math.max(1, options.samples ?? 8);
    this.timeLimitMs = options.timeLimitMs;
    this.rng = createSearchRng(options.seed);
    this.name = name;
  }

  public async computeNextMove(
    maskedState: TState,
    legalActions: TAction[],
    options: AIMoveOptions = {},
  ): Promise<TAction | null> {
    if (!legalActions || legalActions.length === 0) return null;
    if (legalActions.length === 1) return { ...legalActions[0], playerId: this.playerId };

    const limit = options.timeLimitMs ?? this.timeLimitMs;
    const expired = deadlineOf(limit);
    const perSample =
      limit !== undefined ? Math.max(1, Math.floor(limit / this.samples)) : undefined;

    // 手の中身（playerId / timestamp を除く）で票を数える
    const key = (a: BaseGameAction) => {
      const { playerId: _p, timestamp: _t, ...rest } = a;
      return JSON.stringify(rest);
    };
    const votes = new Map<string, number>();
    for (let i = 0; i < this.samples; i++) {
      if (i > 0 && expired()) break;
      let determinized: TState;
      try {
        determinized = this.determinizer.determinize(maskedState, this.playerId, this.rng);
      } catch {
        break;
      }
      const move = await this.inner.computeNextMove(determinized, legalActions, {
        timeLimitMs: perSample,
      });
      if (move) votes.set(key(move), (votes.get(key(move)) ?? 0) + 1);
    }

    let best: TAction = legalActions[0];
    let bestVotes = -1;
    for (const action of legalActions) {
      const v = votes.get(key(action)) ?? 0;
      if (v > bestVotes) {
        bestVotes = v;
        best = action;
      }
    }
    return { ...best, playerId: this.playerId };
  }
}
