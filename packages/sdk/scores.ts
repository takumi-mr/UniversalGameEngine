// packages/sdk/scores.ts
//
// 結果の利得（GameResult.scores）を、探索・学習・解析が共通に使える 0〜1 の値にする。
import type { GameResult, ScoreRange } from "@engine/sdk/GameRules";

/** 範囲が使えるか（有限で、min < max） */
export function isValidScoreRange(range: ScoreRange | undefined): range is ScoreRange {
  return (
    !!range && Number.isFinite(range.min) && Number.isFinite(range.max) && range.min < range.max
  );
}

/**
 * 終局時の playerId にとっての結果を 0〜1 にする（1 = 最良、0 = 最悪）。
 * - 結果に利得（scores）があり、範囲（range）が有効なら: 利得を範囲で 0〜1 に直す（範囲の外は端に丸める）
 * - それ以外は、勝者（winnerIds）から: 勝ち 1・引き分け 0.5・負け 0。winnerIds が空・未設定なら 0.5。
 *   同時勝利（チーム・分け合い）は勝者全員を勝ちとする
 */
export function normalizedUtility(
  result: GameResult,
  playerId: string,
  range?: ScoreRange,
): number {
  const score = result.scores?.[playerId];
  if (isValidScoreRange(range) && typeof score === "number" && Number.isFinite(score)) {
    return Math.min(1, Math.max(0, (score - range.min) / (range.max - range.min)));
  }
  if (!result.winnerIds || result.winnerIds.length === 0) return 0.5;
  return result.winnerIds.includes(playerId) ? 1 : 0;
}
