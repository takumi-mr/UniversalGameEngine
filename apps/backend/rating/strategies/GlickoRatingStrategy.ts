// apps/backend/rating/strategies/GlickoRatingStrategy.ts
import type {
  IRatingStrategy,
  PlayerRatingInput,
  RatingChange,
} from "@engine/backend/rating/types";

export interface GlickoOptions {
  /** デフォルトの初期 RD（レーティング偏差、既定: 350） */
  defaultRD?: number;
  /** RD の下限値（既定: 30） */
  minRD?: number;
  /** RD の上限値（既定: 350） */
  maxRD?: number;
  /** レーティングの下限（既定: 100） */
  minRating?: number;
}

const Q = Math.LN10 / 400; // ≈ 0.00575646273

/**
 * Glicko (Glicko-1) レーティング Strategy。
 * レーティングに加えてレーティング偏差（Rating Deviation: RD）を考慮し、
 * 対局数や対戦相手の信頼度に応じた正確なレーティング更新を行う。
 */
export class GlickoRatingStrategy implements IRatingStrategy {
  public readonly name = "glicko";
  private readonly defaultRD: number;
  private readonly minRD: number;
  private readonly maxRD: number;
  private readonly minRating: number;

  constructor(options: GlickoOptions = {}) {
    this.defaultRD = options.defaultRD ?? 350;
    this.minRD = options.minRD ?? 30;
    this.maxRD = options.maxRD ?? 350;
    this.minRating = options.minRating ?? 100;
  }

  /**
   * g(RD) 関数: 相手の RD に応じた重み係数
   */
  public g(rd: number): number {
    return 1 / Math.sqrt(1 + (3 * Math.pow(Q, 2) * Math.pow(rd, 2)) / Math.pow(Math.PI, 2));
  }

  /**
   * E(r, r_j, rd_j) 期待スコア関数
   */
  public expectedScore(rating: number, opponentRating: number, opponentRD: number): number {
    const gVal = this.g(opponentRD);
    return 1 / (1 + Math.pow(10, (-gVal * (rating - opponentRating)) / 400));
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
        oldRatingDeviation: p.ratingDeviation ?? this.defaultRD,
        newRatingDeviation: p.ratingDeviation ?? this.defaultRD,
      }));
    }

    return players.map((playerI, i) => {
      const rdI = playerI.ratingDeviation ?? this.defaultRD;
      let d2Sum = 0;
      let scoreSum = 0;

      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const playerJ = players[j]!;
        const rdJ = playerJ.ratingDeviation ?? this.defaultRD;

        const gJ = this.g(rdJ);
        const eJ = this.expectedScore(playerI.currentRating, playerJ.currentRating, rdJ);

        // ペアごとの勝敗判定
        let actualScore: number;
        if (playerI.outcome === "win" && playerJ.outcome !== "win") {
          actualScore = 1;
        } else if (playerI.outcome === "loss" && playerJ.outcome !== "loss") {
          actualScore = 0;
        } else {
          actualScore = 0.5;
        }

        d2Sum += Math.pow(gJ, 2) * eJ * (1 - eJ);
        scoreSum += gJ * (actualScore - eJ);
      }

      // d^2 の計算
      const dSquared = 1 / (Math.pow(Q, 2) * d2Sum);
      const v = 1 / Math.pow(rdI, 2) + 1 / dSquared;

      // 新しい RD の計算
      const rawNewRD = Math.sqrt(1 / v);
      const newRD = Math.round(Math.max(this.minRD, Math.min(this.maxRD, rawNewRD)));

      // 新しいレーティングの計算
      const ratingDelta = (Q / v) * scoreSum;
      const rawNewRating = playerI.currentRating + ratingDelta;
      const newRating = Math.max(this.minRating, Math.round(rawNewRating));
      const actualDelta = newRating - playerI.currentRating;

      return {
        playerId: playerI.playerId,
        oldRating: playerI.currentRating,
        newRating,
        delta: actualDelta,
        outcome: playerI.outcome,
        oldRatingDeviation: Math.round(rdI),
        newRatingDeviation: newRD,
      };
    });
  }
}
