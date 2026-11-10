// packages/sdk/IAITensorAdapter.ts
import type { BaseGameState, BaseGameAction } from "@engine/sdk/GameRules";

/**
 * テンソルの形の宣言。学習側（`apps/ml`）はゲームごとの知識を持たず、これだけで入力と出力の形を決める。
 *
 * - `actionCount`: 行動 ID の数（0 〜 actionCount-1）。ネットワークの出力の大きさ
 * - `observationShape`: `encodeState` の形。要素数の積が `encodeState` の長さと一致すること。
 *   3 次元 `[チャンネル, 縦, 横]` なら、行優先で並べた画像として畳み込みネットワークに渡す
 *   （盤全体に敷く特徴量も、アダプタが各チャンネルに並べて返す）。それ以外の形は 1 次元のベクトルとして扱う
 */
export interface TensorSpec {
  actionCount: number;
  observationShape: readonly number[];
}

export interface IAITensorAdapter<TState extends BaseGameState, TAction extends BaseGameAction> {
  /**
   * 現在のゲーム状態を、特定のプレイヤーの視点から数値配列（テンソル）に変換する
   * ※「自分のコマは常に正の値、相手は負の値」のように視点を固定するために playerId が必要
   */
  encodeState: (state: TState, playerId: string) => number[];

  /**
   * 現在の合法手を、AIが出力する数値インデックス（0 ~ N）の配列に変換する
   */
  encodeLegalActions: (state: TState, playerId: string) => number[];

  /**
   * AIが出力したインデックス番号を、実際のゲームアクションに復元する
   */
  decodeAction: (state: TState, actionId: number, playerId: string) => TAction;

  /**
   * テンソルの形の宣言 (オプショナル)。書くと、学習側はゲームの種類を知らなくても入力・出力の形を決められる。
   * 書かないゲームは、学習側が持つ個別の対応（リバーシ・将棋・チェス・囲碁）か、汎用のベクトルとして扱われる
   */
  spec?: TensorSpec;
}
