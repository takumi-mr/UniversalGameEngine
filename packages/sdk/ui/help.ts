// packages/sdk/ui/help.ts
//
// ゲームのヘルプ（ルール説明・盤面つきの図解・操作できるチュートリアル・用語集・部屋ごとのルール）の契約。
// 文言は ui.messages（ロケールごと）に、局面や手のようにコードでしか書けないものは ui.help に書く。
// このファイルは Vue も DOM も import しない（バックエンド・適合性テストからも読む）。
//
// 文言（`games.<type>.` の下）:
// - tabs.<key>.{label,title,content}: ヘルプの章。content は Markdown（{@link parseHelpMarkdown}）
// - glossary.<id>.{term,reading?,body}: 用語集。本文からは `[[id]]` / `[[id|表示]]` でリンクする
// - tutorials.<id>.{title,intro?,done?,steps.<stepId>}: チュートリアル（局面と手は ui.help.tutorials）
// - roomRules.<key>: 部屋の設定で変わるルール（どれを出すかは ui.help.roomRules）
// - rejections.<code>: 手を拒否した理由（ルールセットの explainInvalidAction）
import type { BaseGameAction, BaseGameState } from "@engine/sdk/GameRules";

/** ヘルプの局面で閲覧者（あなた）が座る席の ID。最初の席に座る */
export const HELP_VIEWER_ID = "you";

/** ヘルプの局面で index 番目の席（state.players のキーの順）に座る ID。0 番目が {@link HELP_VIEWER_ID} */
export function helpSeatId(index: number): string {
  return index === 0 ? HELP_VIEWER_ID : `cpu${index}`;
}

/** 局面を作るときにホストが渡す道具 */
export interface HelpSceneContext<S extends BaseGameState> {
  /**
   * ルールセットの初期状態に、全席（{@link helpSeatId} の順）を着席させて開始した状態。
   * 乱数のシードは固定なので、毎回同じ局面になる。返した状態は書き換えてよい（コピー）
   */
  start(options?: Record<string, unknown>): S;
}

/**
 * ヘルプに出す局面（図解）。本文に `::board <id>` と書いた位置に、ゲームの盤面を読み取り専用で出す。
 * 盤面には閲覧者の視点でマスクした状態が渡る（Secret も通常の対局と同じに見える）
 */
export interface HelpScene<S extends BaseGameState, A extends BaseGameAction> {
  /** 局面を作る。`ctx.start()` で開始した状態を書き換えるのが簡単 */
  setup(ctx: HelpSceneContext<S>): S;
  /** 盤面の閲覧者。既定は {@link HELP_VIEWER_ID}。"SPECTATOR" なら観戦者視点 */
  viewer?: string;
  /** 盤面に出すおすすめの手（盤面が props.hint を描く場合。ui.help.hints） */
  hint?: A;
}

/** チュートリアルの 1 ステップ。文言は `tutorials.<id>.steps.<step.id>` */
export interface TutorialStep<S extends BaseGameState, A extends BaseGameAction> {
  id: string;
  /**
   * プレイヤーに指してほしい手か。無ければ説明だけのステップ（「次へ」で進む）。
   * 盤面から届いた手がルール上も合法で、かつこれが true なら適用して次へ進む
   */
  expect?(action: A, state: S): boolean;
  /** 正しい手の後に自動で続ける手（相手の応手など）。正しい手を適用した後の状態を受け取る */
  reply?(state: S): A[];
  /** 盤面に出すおすすめの手（盤面が props.hint を描く場合） */
  hint?: A;
}

/**
 * 操作できるチュートリアル。局面から始めて、ステップごとに説明を出し、指定の手を指してもらう。
 * 手はルールセットでそのまま進める（ルールを書き直さない）
 */
export interface HelpTutorial<S extends BaseGameState, A extends BaseGameAction> {
  setup(ctx: HelpSceneContext<S>): S;
  /** 盤面の閲覧者（手を指す人）。既定は {@link HELP_VIEWER_ID} */
  viewer?: string;
  steps: TutorialStep<S, A>[];
}

/** 部屋の設定で変わるルールの 1 項目。文言は `roomRules.<key>`（params を埋め込む） */
export interface HelpRoomRule {
  key: string;
  params?: Record<string, string | number>;
}

/** ui.help: ヘルプのうち、コードで書くもの */
export interface GameHelp<S extends BaseGameState, A extends BaseGameAction> {
  /** 章（tabs のキー）ごとのアイコン（Material Design Icons の名前。例 "mdi-trophy-outline"） */
  icons?: Record<string, string>;
  /** 図解の局面。本文の `::board <id>` で参照する */
  diagrams?: Record<string, HelpScene<S, A>>;
  /** チュートリアル。キーの順にヘルプに並ぶ */
  tutorials?: Record<string, HelpTutorial<S, A>>;
  /**
   * 部屋の設定で変わるルール（ババ抜き / ジジ抜き、盤の大きさ、試合の回数など）。
   * 対局画面のヘルプで、この部屋の状態（閲覧者視点でマスク済み）から「この部屋のルール」を出す
   */
  roomRules?(state: S): HelpRoomRule[];
  /**
   * 盤面が props.hint（おすすめの手）を描けるか。true なら対局画面に「ヒント」ボタンを出す
   * （人間の相手がいない対局でだけ使える。手はサーバーの AI が考える）
   */
  hints?: boolean;
}

/** レジストリに入れるときの型を消したヘルプ */
export type AnyGameHelp = GameHelp<BaseGameState, BaseGameAction>;
