import type { BaseGameState, GameResult } from "@engine/sdk";
import { userRepo } from "@engine/backend/auth/userStore";
import type { UserRecord } from "@engine/backend/auth/types";
import { isGuestUserId } from "@engine/backend/auth/guest";
import { ratingStrategyRegistry } from "@engine/backend/rating/strategies/registry";
import type { MatchOutcome, PlayerRatingInput, RatingChange } from "@engine/backend/rating/types";

/**
 * プレイヤー ID が Anonymous / ゲストかどうか判定する
 */
export function isAnonymous(playerId: string): boolean {
  const lower = playerId.toLowerCase();
  return (
    lower === "anonymous" ||
    lower.startsWith("anonymous_") ||
    lower.startsWith("guest") ||
    isGuestUserId(lower)
  );
}

export interface ProcessRatingOptions {
  /**
   * 未登録ユーザーや Anonymous が参加している場合でも登録ユーザーのレートを計算するか。
   * 既定 false（不正防止のため、全員が登録ユーザーの場合のみレート戦として扱う）。
   */
  allowAnonymousOpponent?: boolean;
}

/**
 * ゲーム終局時に参加プレイヤーのレーティングを計算・更新する。
 *
 * @param gameType 正規化されたゲーム種別（例: "reversi", "chess"）
 * @param state 終局時のゲーム状態
 * @param result 勝敗結果
 * @param options 設定オプション
 * @returns 適用されたレート変動の配列（対象外なら空配列）
 */
export async function processSessionRatings(
  gameType: string,
  state: BaseGameState,
  result: GameResult,
  options: ProcessRatingOptions = {},
): Promise<RatingChange[]> {
  if (!result.isFinished) return [];

  // 着席しているプレイヤーのリストを取得（重複排除）
  const playerIds = Array.from(
    new Set(
      Object.values(state.players ?? {}).filter(
        (p): p is string => typeof p === "string" && p.length > 0,
      ),
    ),
  );

  // 1 人プレイ（ソロパズル等）やプレイヤーなしはレート対象外
  if (playerIds.length < 2) return [];

  // 各プレイヤーのアカウントを DB から取得
  const userMap = new Map<string, UserRecord>();
  let hasAnonymous = false;

  for (const pid of playerIds) {
    if (isAnonymous(pid)) {
      hasAnonymous = true;
      continue;
    }
    const user = await userRepo.findByUsername(pid);
    if (!user) {
      hasAnonymous = true;
    } else {
      userMap.set(pid, user);
    }
  }

  // Anonymous が混ざっている場合、レート対象外（カジュアル対戦）とする
  if (hasAnonymous && !options.allowAnonymousOpponent) {
    return [];
  }

  // 勝者リスト
  const winnerIds = new Set(result.winnerIds ?? []);
  const isDraw = !result.winnerIds || result.winnerIds.length === 0;

  // Strategy に渡す入力リストを構築
  const inputs: PlayerRatingInput[] = playerIds.map((pid) => {
    const user = userMap.get(pid);
    const currentRating = user?.ratings?.[gameType]?.rating ?? 1500;
    const gamesPlayed = user?.ratings?.[gameType]?.gamesPlayed ?? 0;
    const ratingDeviation = user?.ratings?.[gameType]?.ratingDeviation;

    let outcome: MatchOutcome;
    if (isDraw) {
      outcome = "draw";
    } else if (winnerIds.has(pid)) {
      outcome = "win";
    } else {
      outcome = "loss";
    }

    return {
      playerId: pid,
      currentRating,
      gamesPlayed,
      ratingDeviation,
      outcome,
    };
  });

  // レジストリから Strategy を取得して計算
  const strategy = ratingStrategyRegistry.get(gameType);
  const changes = strategy.calculateChanges(inputs);

  // 登録ユーザーのみ DB に保存
  const appliedChanges: RatingChange[] = [];
  for (const change of changes) {
    if (userMap.has(change.playerId)) {
      await userRepo.updateRating(change.playerId, gameType, {
        newRating: change.newRating,
        outcome: change.outcome,
        newRatingDeviation: change.newRatingDeviation,
      });
      appliedChanges.push(change);
    }
  }

  return appliedChanges;
}
