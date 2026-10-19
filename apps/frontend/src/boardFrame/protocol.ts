// apps/frontend/src/boardFrame/protocol.ts
//
// 拡張機能の盤面の iframe（board-frame.html。sandbox="allow-scripts" なので別オリジン扱い）とホストのやりとり。
// 1. iframe が読み込まれると、親（ホストのページ）に HELLO を送る
// 2. ホストは MessageChannel を作り、init と一緒に port を渡す。以後のやりとりはすべてその port で行う
//    （port を持っているのはホストだけなので、他のページ・他の iframe からのメッセージと取り違えない）
// 値はいつも JSON の複製で渡す（状態は Vue の reactive のことがあり、そのままでは送れない）。
// iframe に渡すのは盤面に必要なものだけ（見えている状態・文言・テーマ）。トークンなどは渡さない。
import type { BaseGameAction, BaseGameState } from "@engine/sdk/GameRules";
import type { GameBoardProps } from "@engine/sdk/ui/board";

/** iframe が親に送る最初のメッセージの type（window.postMessage。ホストは送り元が自分の iframe か確かめる） */
export const FRAME_HELLO = "uge-board-frame:hello";

/** 盤面のテーマ（ホストの Vuetify の CSS 変数。盤面は var(--v-theme-surface) などで色を合わせる） */
export interface FrameTheme {
  /** CSS 変数（"--v-theme-surface" → "21,21,34" など） */
  vars: Record<string, string>;
  /** color-scheme（"dark" / "light"） */
  colorScheme: string;
  fontFamily: string;
}

/**
 * 盤面の大きさの決め方:
 *   fill     ホストの枠の大きさが決まっている（iframe を枠いっぱいにし、盤面は 100% で描く）
 *   content  枠の高さが中身で決まる（iframe の中の盤面の高さをホストに知らせ、iframe の高さにする）
 */
export type FrameSizing = "fill" | "content";

export interface FrameI18n {
  locale: string;
  /** 今の言語の文言の木（無い言葉は既定の言語で埋めたもの） */
  messages: Record<string, unknown>;
}

/** 読み込むバンドル */
export interface FrameBundle {
  /** バンドルの置き場所（絶対 URL。末尾は /） */
  baseUrl: string;
  id: string;
  version: string;
  /** ブラウザ向けのエントリ（baseUrl からの相対） */
  entry: string;
  styles: string[];
}

export interface FrameInit {
  type: "init";
  bundle: FrameBundle;
  game: { type: string; version: string };
  props: GameBoardProps<BaseGameState>;
  i18n: FrameI18n;
  theme: FrameTheme;
  sizing: FrameSizing;
}

/** ホスト → iframe（port） */
export type HostToFrame =
  | { type: "props"; props: GameBoardProps<BaseGameState> }
  | ({ type: "i18n" } & FrameI18n)
  | { type: "theme"; theme: FrameTheme }
  | { type: "unmount" };

/** iframe → ホスト（port） */
export type FrameToHost =
  | { type: "ready" }
  | { type: "action"; action: BaseGameAction }
  | { type: "error"; message: string }
  | { type: "size"; height: number };

/** 送れる形（JSON の複製）にする */
export const plain = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
