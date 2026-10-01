// @engine/ext-chess のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { ChessRuleset } from "@engine/ext-chess/rules/ChessRuleset";
import { ChessTensorAdapter } from "@engine/ext-chess/ai/ChessTensorAdapter";
import { chessHelp } from "@engine/ext-chess/help";
import ja from "@engine/ext-chess/locales/ja.json";
import en from "@engine/ext-chess/locales/en.json";

const chessExtension = defineGameExtension({
  type: "chess",
  version: "1.0.0",
  name: "Chess",
  ruleset: ChessRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "古典的なチェス。",
  emoji: "♟️",
  rules:
    "キング、クイーン、ルーク、ビショップ、ナイト、ポーンを動かして、相手のキングをチェックメイトします。",
  tensorAdapter: ChessTensorAdapter,
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-chess/ui/Chess.vue")),
    messages: { ja: ja.chess, en: en.chess },
    help: chessHelp,
  },
});

const chess3dExtension = defineGameExtension({
  type: "chess_3d",
  version: "1.0.0",
  name: "Chess 3D",
  ruleset: ChessRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "3Dチェス。",
  emoji: "♔",
  rules:
    "キング、クイーン、ルーク、ビショップ、ナイト、ポーンを動かして、相手のキングをチェックメイトします。",
  tensorAdapter: ChessTensorAdapter,
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-chess/ui/Chess3D.vue")),
    messages: { ja: ja.chess_3d, en: en.chess_3d },
    help: chessHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [
  chessExtension as unknown as AnyGameExtension,
  chess3dExtension as unknown as AnyGameExtension,
] satisfies AnyGameExtension[];
