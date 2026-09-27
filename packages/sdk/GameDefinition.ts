// packages/sdk/GameDefinition.ts
//
// エンジンに追加するゲーム（拡張機能）の定義。ルールセット本体と、ロビーに出すための最小限のメタデータを持つ。
// ホスト（バックエンドのゲームレジストリ）はこの形でゲームを受け取って登録する。
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk/GameRules";
import type { IAITensorAdapter } from "@engine/sdk/IAITensorAdapter";

export interface GameDefinition<TState extends BaseGameState, TAction extends BaseGameAction> {
  /** ゲームの識別子。小文字スネークケース（例 `othello_3d`）。部屋・リプレイ・AI アダプタのキーになる */
  type: string;
  name: string;
  ruleset: GameRuleset<TState, TAction>;
  minPlayers: number;
  maxPlayers: number;
  description: string;
  emoji: string;
  rules?: string;
  /**
   * 状態 ⇄ テンソル・行動 ID の変換 (オプショナル)。強化学習（gRPC `Reset` / `Step`）と
   * 外部ボット（`WaitForTurn` / `SubmitTurn`、登録済みボット）の対象にするゲームだけ書く。
   * encodeLegalActions の各 ID は decodeAction で getLegalActions の手と 1 対 1 に戻ること。
   */
  tensorAdapter?: IAITensorAdapter<TState, TAction>;
}

/**
 * レジストリから取り出した定義。具体的な State / Action 型は登録時に消えているので、
 * 利用側はエンジン共通の BaseGameState / BaseGameAction として扱う。
 */
export type AnyGameDefinition = GameDefinition<BaseGameState, BaseGameAction>;

/**
 * ゲーム定義を書くためのヘルパー。値はそのまま返し、State / Action 型の推論だけを助ける。
 * ```ts
 * export default defineGame({ type: "tic_tac_toe", name: "Tic Tac Toe", ruleset: TicTacToeRuleset, ... });
 * ```
 */
export function defineGame<TState extends BaseGameState, TAction extends BaseGameAction>(
  definition: GameDefinition<TState, TAction>,
): GameDefinition<TState, TAction> {
  return definition;
}
