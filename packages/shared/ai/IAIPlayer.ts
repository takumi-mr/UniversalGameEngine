// packages/shared/ai/IAIPlayer.ts
import type { BaseGameState, BaseGameAction } from "@engine/sdk";

/**
 * すべてのAI・探索ソルバーが実装すべき共通インターフェース
 */
export interface IAIPlayer<TState extends BaseGameState, TAction extends BaseGameAction> {
  /**
   * AIの識別名（ログ出力やUI表示用）
   */
  readonly name: string;

  /**
   * AI自身のプレイヤーID（エンジン上でのID）
   */
  readonly playerId: string;

  /**
   * 現在の状態と合法手のリストを受け取り、次に実行するアクションを決定する。
   * 探索（MCTSやMiniMaxなど）で時間がかかることを想定し、非同期(Promise)とする。
   * @param state 現在のゲーム状態。AI から見えない情報があるときは AI 視点でマスクされた状態
   *   （engine.getMaskedState。options.hiddenInformation が true）、無ければ完全な状態
   * @param legalActions 現在のAIが実行可能なアクションの完全なリスト
   * @returns 決定したアクション。打てる手がない場合は null。
   */
  computeNextMove(
    state: TState,
    legalActions: TAction[],
    options?: AIMoveOptions,
  ): Promise<TAction | null>;

  observeAction?(action: TAction, newState: TState): void;

  notifyGameEnd?(result: { winner?: string; reason?: string }): void;

  reset?(): void;

  getDiagnostics?(): Record<string, AIDiagnosticValue>;

  /**
   * 局面の全合法手の評価（リプレイの解析用）。探索系 AI だけが実装する（評価できなければ null）。
   * 引数は computeNextMove と同じ（見えない情報があるときはマスク済みの状態 + hiddenInformation）
   */
  analyzeMoves?(
    state: TState,
    legalActions: TAction[],
    options?: AIMoveOptions,
  ): Promise<MoveEvaluation<TAction>[] | null>;

  evaluateState?(state: TState): Promise<{
    value: number;
    policy: Map<string, number>;
  }>;
}

/** 局面での手 1 つの評価（探索の根での統計） */
export interface MoveEvaluation<TAction extends BaseGameAction = BaseGameAction> {
  action: TAction;
  /** 探索がその手を選んだ回数。0 なら評価できていない */
  visits: number;
  /** 指す人から見た期待結果（勝ち 1 / 引き分け 0.5 / 負け 0）。visits が 0 なら 0 */
  value: number;
}

export interface AIMoveOptions {
  timeLimitMs?: number;
  iterationLimit?: number;
  /**
   * state が AI 視点でマスクされた状態か（AI から見えない情報がある）。
   * true のとき、探索系 AI は見えない部分を決定化で埋めてから読む（ルールの reduce はマスク済みの状態では動かない）
   */
  hiddenInformation?: boolean;
}

/**
 * 診断情報の値に使用できる型（再帰的定義）
 */
export type AIDiagnosticValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | { [key: string]: AIDiagnosticValue }
  | AIDiagnosticValue[];
