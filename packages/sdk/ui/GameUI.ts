// packages/sdk/ui/GameUI.ts
//
// ゲームの画面（盤面・効果音・文言）の定義と、ルールと画面をまとめた拡張機能の定義。
// Vue は型としてだけ参照し、実行時には読まない（vueBoard は Vue 部分を遅延ロードする）ので、
// このファイルはバックエンド（Vue なし）から import しても動く。
import type { BaseGameAction, BaseGameState } from "@engine/sdk/GameRules";
import type { GameDefinition } from "@engine/sdk/GameDefinition";
import type { Component } from "vue";
import type { AnyGameBoard } from "@engine/sdk/ui/board";
import type { GameSoundProfile } from "@engine/sdk/ui/sound";
import type { GameHelp } from "@engine/sdk/ui/help";

export type {
  AnyGameBoard,
  BoardContext,
  GameBoard,
  GameBoardProps,
  GameHost,
  MountedBoard,
} from "@engine/sdk/ui/board";
export { defineGameBoard } from "@engine/sdk/ui/board";
export type {
  AnyGameHelp,
  GameHelp,
  HelpRoomRule,
  HelpScene,
  HelpSceneContext,
  HelpTutorial,
  TutorialStep,
} from "@engine/sdk/ui/help";
export { HELP_VIEWER_ID, helpSeatId } from "@engine/sdk/ui/help";

/** ゲーム選択画面のカテゴリ */
export type GameCategory = "Board Games" | "Card Games" | "Puzzles" | "Special";

/**
 * Vue の盤面コンポーネントが発行するイベント。`defineEmits<GameBoardEmits<MyAction>>()`。
 * defineVueBoard が `ctx.send` につなぐ
 */
export interface GameBoardEmits<A extends BaseGameAction> {
  (e: "action", action: A): void;
}

/**
 * ゲーム選択画面などに出す画像。URL（`https://...`・ホストの `public/` からの `/images/...`・data URI）か、
 * 画像ファイルの遅延ロード（`() => import("./assets/icon.png")`。default export が URL）。
 * 遅延ロードならバンドルでは data URI のチャンクになり、使う画面で初めて読む（バックエンドは読まない）
 */
export type GameImage = string | (() => Promise<{ default: string }>);

/** 盤面の遅延ロード。モジュールの default export が GameBoard */
export type GameBoardLoader = () => Promise<{ default: AnyGameBoard }>;

/**
 * Vue の盤面コンポーネントの遅延ロードを、盤面（GameBoard）の遅延ロードにする。
 * `ui: { board: vueBoard(() => import("./ui/MyBoard.vue")) }`。
 * Vue と SDK の Vue 部分は呼ばれたとき（画面を出すとき）に初めて読むので、バックエンドがエントリを読んでも Vue は実行されない
 */
export function vueBoard(
  loader: () => Promise<{ default: Component }>,
  options?: import("@engine/sdk/ui/vueBoard").VueBoardOptions,
): GameBoardLoader {
  return async () => {
    const { loadVueBoard } = await import("@engine/sdk/ui/vueBoard");
    return loadVueBoard(loader, options);
  };
}

/**
 * 1 つのロケールでのゲームの文言。ホストは `games.<type>` の下に取り込むので、
 * 盤面コンポーネントからは `t("games.<type>.xxx")` で読める。
 * name / description / rules はロビー・ヘルプで使う。ヘルプの文言（tabs・glossary・tutorials・roomRules・
 * rejections）の形は `@engine/sdk/ui/help` の冒頭を参照。本文は Markdown のサブセット（`@engine/sdk/ui/helpMarkdown`）
 */
export interface GameMessages {
  name: string;
  description: string;
  rules?: string;
  /**
   * 部屋作成画面の入力欄の文言（GameDefinition.createOptions のキーごと）。
   * choices は選択肢（oneOfOption）の値 → 表示名。無ければ値をそのまま出す
   */
  options?: Record<string, CreateOptionMessages>;
  /** ゲームの解析の指標の名前（GameDefinition.analysis.metrics のキーごと）。無ければキーを出す */
  analysis?: Record<string, string>;
  [key: string]: unknown;
}

/** 部屋作成画面の入力欄 1 つの文言 */
export interface CreateOptionMessages {
  label: string;
  /** 入力欄の下に出す説明 */
  hint?: string;
  choices?: Record<string, string>;
}

/**
 * フロント側のゲーム定義。ルール・人数・説明などのメタ情報は GameDefinition が持つので、
 * ここには「画面をどう出すか」だけを書く。
 */
export interface GameUIDefinition<
  S extends BaseGameState = BaseGameState,
  A extends BaseGameAction = BaseGameAction,
> {
  /** GameDefinition の type と一致させる */
  type: string;
  category: GameCategory;
  /**
   * アイコン画像 (オプショナル)。ゲーム選択画面・部屋一覧などで GameDefinition.emoji の代わりに出す。
   * 正方形・透過 PNG / SVG を推奨。読み込めなければ emoji を出す
   */
  icon?: GameImage;
  /**
   * 背景画像 (オプショナル)。ゲーム選択画面のカード（サムネイル）の背景に敷く。
   * 横長（16:9 程度）を推奨。上に名前・説明を重ねるので、ホストが暗いグラデーションをかける
   */
  background?: GameImage;
  /**
   * 対局画面・リプレイ画面で使う盤面（遅延ロード。default export が GameBoard）。
   * Vue のコンポーネントなら `vueBoard(() => import("./ui/MyBoard.vue"))`、
   * フレームワークを使わないなら `() => import("./ui/board")`（`defineGameBoard({ mount })` を default export）。
   * 未指定なら Raw State（JSON）表示にフォールバックする。
   */
  board?: GameBoardLoader;
  /**
   * リプレイ画面でも board を使うか。既定は board があれば true。
   * リプレイ（観戦者視点・アクション不可）で崩れる盤面は false にする。
   */
  replay?: boolean;
  /**
   * ゲーム固有の効果音・BGM の定義（遅延ロード）。`defineSoundProfile({...})` を default export した
   * モジュールを `() => import("./sound")` で置く。未指定でも開始・手番・勝敗の共通音は鳴る。
   */
  sound?: () => Promise<{ default: GameSoundProfile }>;
  /**
   * ロケール（"ja" / "en"）ごとの文言。ロビーに名前を出すので遅延ロードしない。
   * ホストのフォールバックロケール（en）は必ず用意する
   */
  messages?: Record<string, GameMessages>;
  /**
   * 部屋を作る直前にクライアントで作成時 options を用意する (オプショナル)。
   * 例: 数独の問題を生成して `initialBoard` に入れる。返した値は GameDefinition.createOptions で検証される。
   * options は部屋作成画面で選んだルールの設定（createOptions の入力欄の値。未入力の項目は無い）
   */
  prepareCreateOptions?: (
    options: Readonly<Record<string, unknown>>,
  ) => Promise<Record<string, unknown> | undefined>;
  /**
   * ヘルプのうち、コードで書くもの (オプショナル): 図解の局面・チュートリアル・部屋ごとのルール・ヒントの対応。
   * 文言は messages に書く（`@engine/sdk/ui/help`）
   */
  help?: GameHelp<S, A>;
}

/** 型推論のためのヘルパー */
export function defineGameUI(def: GameUIDefinition): GameUIDefinition {
  return def;
}

/**
 * 拡張機能としてのゲーム: ルール（GameDefinition）と画面（ui）を 1 つにまとめたもの。
 * GameDefinition としてそのままゲームレジストリに登録でき、画面は {@link getExtensionUI} で取り出す。
 * ui の board / sound は遅延ロードなので、バックエンドがこの定義を読み込んでも Vue は実行されない。
 */
export interface GameExtension<
  TState extends BaseGameState,
  TAction extends BaseGameAction,
> extends GameDefinition<TState, TAction> {
  // State / Action はルールセットから推論する（ヘルプの局面・手の書き方で推論が変わらないように NoInfer）
  ui?: Omit<GameUIDefinition<NoInfer<TState>, NoInfer<TAction>>, "type">;
}

/**
 * レジストリに入れるときの型を消した拡張機能。拡張機能パッケージの index.ts は
 * `export default [...] satisfies AnyGameExtension[]` のように、含むゲームの一覧を default export する
 */
export type AnyGameExtension = GameExtension<BaseGameState, BaseGameAction>;

/** 型推論のためのヘルパー。拡張機能のエントリ（index.ts）の default export に使う */
export function defineGameExtension<TState extends BaseGameState, TAction extends BaseGameAction>(
  extension: GameExtension<TState, TAction>,
): GameExtension<TState, TAction> {
  return extension;
}

/** 拡張機能から画面の定義を取り出す。ui を持たない（ルールだけの）拡張機能は undefined */
export function getExtensionUI<TState extends BaseGameState, TAction extends BaseGameAction>(
  extension: GameExtension<TState, TAction>,
): GameUIDefinition<TState, TAction> | undefined {
  return extension.ui ? { type: extension.type, ...extension.ui } : undefined;
}
