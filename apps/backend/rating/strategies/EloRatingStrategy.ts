// apps/backend/rating/strategies/EloRatingStrategy.ts
import type {
  IRatingStrategy,
  PlayerRatingInput,
  RatingChange,
} from "@engine/backend/rating/types";

export interface EloOptions {
  /** 変動係数 K（既定: 32） */
  kFactor?: number;
  /** レーティングの下限（既定: 100） */
  minRating?: number;
}

/**
 * 標準 Elo レーティング Strategy。
 * 2 人対戦（1v1）および多人数対戦（Pairwise Elo）に対応する。
 */
export class EloRatingStrategy implements IRatingStrategy {
  public readonly name = "elo";
  private readonly kFactor: number;
  private readonly minRating: number;

  constructor(options: EloOptions = {}) {
    this.kFactor = options.kFactor ?? 32;
    this.minRating = options.minRating ?? 100;
  }

  /**
   * 2 者間の期待勝率を計算する: E_A = 1 / (1 + 10^((R_B - R_A) / 400))
   */
  public calculateExpectedScore(ratingA: number, ratingB: number): number {
    return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
  }

  public calculateChanges(players: PlayerRatingInput[]): RatingChange[] {
    const n = players.length;
    if (n < 2) {
      return players.map((p) => ({
        playerId: p.playerId,
        oldRating: p.currentRating,
        newRating: p.currentRating,
        delta: 0,
        outcome: p.outcome,
      }));
    }

    return players.map((playerI, i) => {
      let sumDiff = 0;

      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const playerJ = players[j]!;

        const expectedScore = this.calculateExpectedScore(
          playerI.currentRating,
          playerJ.currentRating,
        );

        // ペアごとの勝敗判定
        let actualScore: number;
        if (playerI.outcome === "win" && playerJ.outcome !== "win") {
          actualScore = 1;
        } else if (playerI.outcome === "loss" && playerJ.outcome !== "loss") {
          actualScore = 0;
        } else {
          // 両者とも win、両者とも loss、あるいは draw
          actualScore = 0.5;
        }

        sumDiff += actualScore - expectedScore;
      }

      // 相手の人数 (n - 1) で割ることで 1v1 のときは通常の Elo と完全一致する
      const delta = Math.round((this.kFactor / (n - 1)) * sumDiff);
      const newRating = Math.max(this.minRating, playerI.currentRating + delta);
      const actualDelta = newRating - playerI.currentRating;

      return {
        playerId: playerI.playerId,
        oldRating: playerI.currentRating,
        newRating,
        delta: actualDelta,
        outcome: playerI.outcome,
      };
    });
  }
}
