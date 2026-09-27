// packages/sdk/GameEngine.ts
//
// ホスト（サーバー・クライアント・AI）から見たエンジンの契約。
// 実装は @engine/shared の UniversalEngine。ルールセットはこのインターフェースに依存せず、
// エンジンが GameRuleset をどう動かすかをホスト側のコードが参照するための型。
import type {
  BaseGameAction,
  BaseGameState,
  BuiltinAction,
  GameRecord,
  GameResult,
} from "@engine/sdk/GameRules";

export interface DispatchOptions {
  /**
   * 組み込みアクション（JOIN の着席・START のフォールバック・TIMEOUT・LEAVE）を有効にするか。既定 true。
   * クライアントから届いたアクションは false で dispatch し、ルールセットの isValidAction が
   * 受け付けるものだけを適用する（着席していない相手を勝手に開始させる・途中参加する等を防ぐ）。
   * サーバー内部の着席・自動開始・締切処理だけが true で呼ぶ。
   */
  builtin?: boolean;
}

/**
 * リプレイ（GameRecord）を組み立てるためにエンジンが内部に持つ情報。
 * state と一緒に永続化しておけば、別インスタンスで loadState したエンジンでも
 * 完全な GameRecord を出力できる。
 */
export interface EngineReplayData<TState extends BaseGameState, TAction extends BaseGameAction> {
  initialState: TState;
  history: TAction[];
  stateHashes: string[];
  snapshotState?: TState;
  snapshotVersion: number;
}

/** クライアント由来のアクションを拒否した理由 */
export type ClientActionRejection =
  | "NOT_OBJECT"
  | "INVALID_TYPE"
  | "FORBIDDEN_KEY"
  | "INVALID_VALUE"
  | "TOO_DEEP"
  | "TOO_LARGE"
  | "SCHEMA";

export type ClientActionResult<TAction extends BaseGameAction> =
  | { ok: true; action: TAction }
  | { ok: false; reason: ClientActionRejection; message: string };

/**
 * GameRuleset を実行するエンジンの公開インターフェース。
 * 状態の保持・組み込みアクション（BuiltinAction）の解決・Secret のマスク・乱数の供給・
 * リプレイ記録はエンジンの責務で、ルールセットは純粋関数だけを提供する。
 */
export interface IGameEngine<TState extends BaseGameState, TAction extends BaseGameAction> {
  /** 現在の状態（マスクなし）。サーバー内部・AI 探索用 */
  getState(): TState;

  /** playerId から見える状態。Secret<T> を展開・伏せ字化し、サーバーシードを取り除く */
  getMaskedState(playerId: string): TState;

  /** 配信メタとして viewerId に渡すアクション。null は配信しないことを表す */
  getMaskedAction(action: TAction, viewerId: string): TAction | null;

  /**
   * アクションを適用する。適用されれば true。
   * クライアント由来のアクションは validateClientAction を通してから `{ builtin: false }` で渡す
   */
  dispatch(action: TAction | BuiltinAction, options?: DispatchOptions): boolean;

  /** クライアント由来のアクションの形を検証する（構造の検査 + ルールセットの actionSchema） */
  validateClientAction(input: unknown): ClientActionResult<TAction>;

  /** playerId が現在指せる合法手 */
  getLegalActions(playerId: string): TAction[];

  /** 勝敗判定。WAITING の間は常に未決 */
  checkWinCondition(): GameResult;

  /** 永続化していた状態（と任意でリプレイ情報）から復元する */
  loadState(savedState: TState, replay?: TAction[] | EngineReplayData<TState, TAction>): void;

  /** state と一緒に永続化するリプレイ情報 */
  getReplayData(): EngineReplayData<TState, TAction>;

  /** 対局の全記録（終局後はサーバーシードを含む） */
  getGameRecord(gameId: string): GameRecord<TState, TAction>;
}
