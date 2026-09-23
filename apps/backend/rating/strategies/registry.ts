// apps/backend/rating/strategies/registry.ts
import type { IRatingStrategy } from "@engine/backend/rating/types";
import { EloRatingStrategy } from "@engine/backend/rating/strategies/EloRatingStrategy";

class RatingStrategyRegistry {
  private readonly strategies = new Map<string, IRatingStrategy>();
  private defaultStrategy: IRatingStrategy = new EloRatingStrategy();

  /**
   * ゲーム種別ごとの Strategy を登録する
   */
  public register(gameType: string, strategy: IRatingStrategy): void {
    this.strategies.set(gameType.toLowerCase(), strategy);
  }

  /**
   * ゲーム種別に対応する Strategy を取得する。未登録なら既定の Strategy を返す
   */
  public get(gameType: string): IRatingStrategy {
    return this.strategies.get(gameType.toLowerCase()) ?? this.defaultStrategy;
  }

  /**
   * デフォルトの Strategy を設定する
   */
  public setDefault(strategy: IRatingStrategy): void {
    this.defaultStrategy = strategy;
  }
}

export const ratingStrategyRegistry = new RatingStrategyRegistry();
