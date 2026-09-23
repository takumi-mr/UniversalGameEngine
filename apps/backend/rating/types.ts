// apps/backend/rating/types.ts
//
// レーティング計算の型定義と Strategy パターンの契約。

/** プレイヤーの勝敗結果 */
export type MatchOutcome = "win" | "loss" | "draw";

/** Strategy に渡す各プレイヤーの入力情報 */
export interface PlayerRatingInput {
  playerId: string;
  currentRating: number;
  outcome: MatchOutcome;
  /** レーティング偏差（Glicko 用） */
  ratingDeviation?: number;
  /** 必要に応じて追加コンテキスト（対局数、スコア、順位等） */
  gamesPlayed?: number;
  score?: number;
  rank?: number;
}

/** Strategy の計算結果（各プレイヤーのレート変動） */
export interface RatingChange {
  playerId: string;
  oldRating: number;
  newRating: number;
  delta: number;
  outcome: MatchOutcome;
  oldRatingDeviation?: number;
  newRatingDeviation?: number;
}

/**
 * レーティング計算アルゴリズムの Strategy インターフェース。
 * Elo 以外にも Glicko や固定ポイント制などのアルゴリズムを差し替え可能にする。
 */
export interface IRatingStrategy {
  readonly name: string;
  /**
   * 参加プレイヤー全員の情報から各プレイヤーのレート変動を計算する。
   * 2人対戦だけでなく多人数（N >= 3）にも対応する。
   */
  calculateChanges(players: PlayerRatingInput[]): RatingChange[];
}
