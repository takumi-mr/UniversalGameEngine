// packages/shared/ai/searchUtils.ts
//
// 探索系 AI（MCTS / Minimax）が、どのルールセットでも同じように動くための共通部品。
// - 乱数: ルールセットは rng 必須（requireRng）なので、探索中の reduce にも探索用の乱数を渡す。
//         MCTS / ISMCTS は反復ごとにルートから手を適用し直すので、乱数で決まる展開は反復ごとに引き直される（searchTree.ts）
// - 勝敗: GameResult.winnerIds で判定する（message の文言には依存しない）
// - 手番: activePlayers のうち合法手を持つプレイヤー。MCTS / ISMCTS は同時手番を互いの手を見ずに選ぶものとして読む
//         （searchTree.ts の moversOf）。chooseActor（1 人を選ぶ）はロールアウトと Minimax が使う
import {
  normalizedUtility,
  type BaseGameAction,
  type BaseGameState,
  type GameResult,
  type GameRuleset,
  type IGameRNG,
  type ScoreRange,
} from "@engine/sdk";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";

/** 探索用の乱数。seed を渡せば探索結果を再現できる（テスト用） */
export function createSearchRng(seed?: number): IGameRNG {
  return new MersenneTwisterRNG(seed ?? Math.floor(Math.random() * 2 ** 31));
}

/**
 * 終局時の playerId にとっての結果（0〜1）。ゲームが利得（scores）と範囲（range）を持てばそれを 0〜1 に直した値、
 * 無ければ勝ち 1 / 引き分け 0.5 / 負け 0（winnerIds が空・未設定なら 0.5。同時勝利は勝者全員を勝ちとする）
 */
export function outcomeFor(result: GameResult, playerId: string, range?: ScoreRange): number {
  return normalizedUtility(result, playerId, range);
}

export interface ActorChoice<TAction> {
  actor: string;
  actions: TAction[];
}

/**
 * 次に手を出すプレイヤーと、その合法手。activePlayers のうち合法手を持つ最初のプレイヤー
 * （prefer が手番に含まれ合法手を持てば、そのプレイヤーを優先する）。誰も指せなければ null
 */
export function chooseActor<TState extends BaseGameState, TAction extends BaseGameAction>(
  ruleset: GameRuleset<TState, TAction>,
  state: TState,
  prefer?: string,
): ActorChoice<TAction> | null {
  const active = state.activePlayers ?? [];
  const order =
    prefer && active.includes(prefer) ? [prefer, ...active.filter((p) => p !== prefer)] : active;
  for (const actor of order) {
    const actions = ruleset.getLegalActions(state, actor);
    if (actions.length > 0) return { actor, actions };
  }
  return null;
}

/**
 * 探索中に 1 手進める。アクションにはエンジンと同じく playerId を付ける。
 * ルールセットが例外を投げたら null（その手は探索から外す。1 つのゲームの不具合で探索全体を止めない）
 */
export function stepState<TState extends BaseGameState, TAction extends BaseGameAction>(
  ruleset: GameRuleset<TState, TAction>,
  state: TState,
  action: TAction,
  actor: string,
  rng: IGameRNG,
): TState | null {
  try {
    return ruleset.reduce(state, { ...action, playerId: actor }, rng);
  } catch {
    return null;
  }
}

/** 思考時間の締切。limitMs が無ければ締切なし */
export function deadlineOf(limitMs: number | undefined): () => boolean {
  if (limitMs === undefined || !Number.isFinite(limitMs)) return () => false;
  const end = Date.now() + limitMs;
  return () => Date.now() >= end;
}
