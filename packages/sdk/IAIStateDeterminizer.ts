// packages/sdk/IAIStateDeterminizer.ts
import type { BaseGameState } from "@engine/sdk/GameRules";
import type { IGameRNG } from "@engine/sdk/IGameRNG";

/**
 * 不完全情報ゲームにおける「情報集合（Information Set）」から、
 * 矛盾のない「確定状態（決定化状態）」をサンプリングするためのインターフェース。
 *
 * 探索系 AI（ISMCTS など）は相手の手札・山札などを見ずに指すため、見えない部分をこれでランダムに埋めた
 * 状態を何通りも作って読む。GameDefinition.determinizer に付けると、ホストの AI が使う
 * （付けないゲームでは、隠れた情報がある局面の探索系 AI は合法手からランダムに指す）。
 */
export interface IAIStateDeterminizer<TState extends BaseGameState> {
  /**
   * 現在のプレイヤー視点でのマスクされた状態から、手札や隠し情報などを矛盾なく埋めた状態を 1 つ返す。
   *
   * 入力はエンジンの getMaskedState(viewpointPlayerId) の形: Secret<T> の包みは外れていて、
   * 見える Secret は中身 T、見えない Secret は maskedValue（既定 "?"）になっている。
   * 出力はルールセットの reduce にそのまま渡せる形にする: Secret の包み（createSecret）を元に戻し、
   * 見えない部分は「見えている情報（自分の手札・場に出たカード・枚数など）と矛盾しない値」で埋める。
   *
   * @param maskedState AIが観測している現在の状態（不完全情報）
   * @param viewpointPlayerId 視点となるプレイヤーID
   * @param rng 見えない部分を埋めるための乱数（探索側が渡す。省略時は実装に任せる）
   * @returns 決定化された（推論用の）完全情報状態
   */
  determinize(maskedState: TState, viewpointPlayerId: string, rng?: IGameRNG): TState;
}
