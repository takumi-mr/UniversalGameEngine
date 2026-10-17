// packages/sdk/GameDefinition.ts
//
// エンジンに追加するゲーム（拡張機能）の定義。ルールセット本体と、ロビーに出すための最小限のメタデータを持つ。
// ホスト（バックエンドのゲームレジストリ）はこの形でゲームを受け取って登録する。
import type { BaseGameAction, BaseGameState, GameResult, GameRuleset } from "@engine/sdk/GameRules";
import type { IAIStateDeterminizer } from "@engine/sdk/IAIStateDeterminizer";
import type { IAITensorAdapter } from "@engine/sdk/IAITensorAdapter";
import type { CreateOptionsSchema } from "@engine/sdk/options";

export interface GameDefinition<TState extends BaseGameState, TAction extends BaseGameAction> {
  /** ゲームの識別子。小文字スネークケース（例 `reversi_3d`）。部屋・リプレイ・AI アダプタのキーになる */
  type: string;
  /**
   * ルールのバージョン（semver）。ホストは部屋とリプレイ記録に作成時のバージョンを残し、
   * 記録はその版を動かせる定義（同じ版か、メジャーが同じ版）で復元・再生する（`rulesVersion.ts`。ホストは同じゲームの複数の版を持てる）。
   * 状態・アクションの形や遷移を変えたら MAJOR、互換のある追加は MINOR、挙動を変えない修正は PATCH を上げる。
   * 画面や文言だけの変更ではルールのバージョンは上げない（拡張機能パッケージの version を上げる）
   */
  version: string;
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
  /**
   * 隠された情報（Secret）を埋める決定化 (オプショナル)。相手の手札・山札など、プレイヤーから見えない情報がある
   * ゲームで探索系 AI（mcts / minimax）を正しく（見えない情報を覗かずに）指させるときに書く。
   * 無いゲームでは、隠れた情報がある局面の探索系 AI は合法手からランダムに指す
   */
  determinizer?: IAIStateDeterminizer<TState>;
  /**
   * 部屋作成時にクライアントが指定できる options (オプショナル)。キーごとの検証関数で、
   * ここに無いキー・検証を通らない値はホストが捨てる（`options.ts` の integerOption など）。
   * 共通キー（clientSeed / playersConfig / addAi）はホストが扱うので書かない。
   * 部品で作った項目は部屋作成画面に入力欄が出る（並びはここに書いた順。文言は `games.<type>.options.<key>`、
   * 既定値は部品の `default` に書き、ルールセットが options を省いたときの値と合わせる。出さないものは `hidden: true`）
   */
  createOptions?: CreateOptionsSchema;
  /**
   * createOptions を通した後の、キーをまたぐ制約 (オプショナル)。通してよい options を返す。
   * 例: 地雷の数は盤面のマス数より少ない
   */
  refineCreateOptions?: (options: Record<string, unknown>) => Record<string, unknown>;
  /**
   * ゲームの解析（`uge-ext analyze`・開発サーバーの「解析」タブ）に足す、ゲーム固有の指標 (オプショナル)。
   * 解析は手数・合法手の数・席ごとの勝率などをどのゲームにも測る。点差や残り枚数のように、そのゲームでしか
   * 意味の無い値はここに書く（ルールの設定を振って比べるときの物差しになる）
   */
  analysis?: GameAnalysisSpec<TState>;
}

/** ゲームの解析に足す、ゲーム固有の指標 */
export interface GameAnalysisSpec<TState extends BaseGameState> {
  /**
   * 終局した状態から測る値（キーが指標の名前。文言は `games.<type>.analysis.<キー>`、無ければキーを出す）。
   * 終局した対局ごとに呼ばれ、平均・分布を報告する。undefined を返した対局は数えない。
   * 例: `{ margin: (s) => Math.abs(s.scores["1"] - s.scores["-1"]) }`
   */
  metrics?: Record<string, GameAnalysisMetric<TState>>;
}

/** ゲーム固有の指標。state は終局したマスク前の状態、playerIds は着席順（席 1 が先頭） */
export type GameAnalysisMetric<TState extends BaseGameState> = (
  state: TState,
  context: { playerIds: readonly string[]; result: GameResult },
) => number | undefined;

/**
 * レジストリから取り出した定義。具体的な State / Action 型は登録時に消えているので、
 * 利用側はエンジン共通の BaseGameState / BaseGameAction として扱う。
 */
export type AnyGameDefinition = GameDefinition<BaseGameState, BaseGameAction>;

/**
 * ゲーム定義を書くためのヘルパー。値はそのまま返し、State / Action 型の推論だけを助ける。
 * ```ts
 * export default defineGame({ type: "tic_tac_toe", version: "1.0.0", name: "Tic Tac Toe", ruleset: TicTacToeRuleset, ... });
 * ```
 */
export function defineGame<TState extends BaseGameState, TAction extends BaseGameAction>(
  definition: GameDefinition<TState, TAction>,
): GameDefinition<TState, TAction> {
  return definition;
}
