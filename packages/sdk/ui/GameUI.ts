// packages/sdk/ui/GameUI.ts
//
// ゲームの画面（盤面コンポーネント・効果音）の契約と、ルールと画面をまとめた拡張機能の定義。
// Vue は型としてだけ参照するので、このファイルはバックエンド（Vue なし）から import しても動く。
import type { Component } from "vue";
import type { BaseGameAction, BaseGameState } from "@engine/sdk/GameRules";
import type { GameDefinition } from "@engine/sdk/GameDefinition";
import type { GameSoundProfile } from "@engine/sdk/ui/sound";

/** ゲーム選択画面のカテゴリ */
export type GameCategory = "Board Games" | "Card Games" | "Puzzles" | "Special";

/**
 * ホスト（対局画面・リプレイ画面）が盤面コンポーネントに渡す props。
 * 盤面コンポーネントは `defineProps<GameBoardProps<MyState>>()` で受け取り、
 * アクションは `action` イベント（{@link GameBoardEmits}）で返す。
 */
export interface GameBoardProps<S extends BaseGameState> {
  /** 閲覧者視点でマスク済みの状態（Secret は展開済み。`revealed()` で読む） */
  state: S;
  /** 自分の ID。観戦者・リプレイでは "SPECTATOR" か未指定 */
  myPlayerId?: string;
  /** 部屋 ID（リプレイでは記録 ID か "replay"） */
  gameId?: string;
  /** サーバー時刻とのずれ（ms）。サーバー時刻 = Date.now() - clockSkew。締切・リアルタイム系で使う */
  clockSkew?: number;
}

/** 盤面コンポーネントが発行するイベント。`defineEmits<GameBoardEmits<MyAction>>()` */
export interface GameBoardEmits<A extends BaseGameAction> {
  (e: "action", action: A): void;
}

/**
 * 1 つのロケールでのゲームの文言。ホストは `games.<type>` の下に取り込むので、
 * 盤面コンポーネントからは `t("games.<type>.xxx")` で読める。
 * name / description / rules はロビー・ヘルプで使う。tabs はヘルプの章立て（`tabs.<key>.{label,title,content}`）
 */
export interface GameMessages {
  name: string;
  description: string;
  rules?: string;
  [key: string]: unknown;
}

/**
 * フロント側のゲーム定義。ルール・人数・説明などのメタ情報は GameDefinition が持つので、
 * ここには「画面をどう出すか」だけを書く。
 */
export interface GameUIDefinition {
  /** GameDefinition の type と一致させる */
  type: string;
  category: GameCategory;
  /**
   * 対局画面・リプレイ画面で使う盤面コンポーネント（遅延ロード）。
   * 未指定なら Raw State（JSON）表示にフォールバックする。
   */
  component?: () => Promise<{ default: Component }>;
  /**
   * リプレイ画面でも component を使うか。既定は component があれば true。
   * リプレイ（観戦者視点・アクション不可）で崩れるコンポーネントは false にする。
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
   * 例: 数独の問題を生成して `initialBoard` に入れる。返した値は GameDefinition.createOptions で検証される
   */
  prepareCreateOptions?: () => Promise<Record<string, unknown> | undefined>;
}

/** 型推論のためのヘルパー */
export function defineGameUI(def: GameUIDefinition): GameUIDefinition {
  return def;
}

/**
 * 拡張機能としてのゲーム: ルール（GameDefinition）と画面（ui）を 1 つにまとめたもの。
 * GameDefinition としてそのままゲームレジストリに登録でき、画面は {@link getExtensionUI} で取り出す。
 * ui の component / sound は遅延ロードなので、バックエンドがこの定義を読み込んでも Vue は実行されない。
 */
export interface GameExtension<
  TState extends BaseGameState,
  TAction extends BaseGameAction,
> extends GameDefinition<TState, TAction> {
  ui?: Omit<GameUIDefinition, "type">;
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
): GameUIDefinition | undefined {
  return extension.ui ? { type: extension.type, ...extension.ui } : undefined;
}
