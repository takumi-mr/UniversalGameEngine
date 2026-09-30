// @engine/ext-tictactoe のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import { tictactoeHelp } from "@engine/ext-tictactoe/help";
import ja from "@engine/ext-tictactoe/locales/ja.json";
import en from "@engine/ext-tictactoe/locales/en.json";

const tictactoeExtension = defineGameExtension({
  type: "tictactoe",
  version: "1.0.0",
  name: "Tic Tac Toe",
  ruleset: TicTacToeRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "古典的な三目並べ。",
  emoji: "⭕",
  rules: "3x3のマス目に○と×を交互に書き、3つ並べたほうが勝ちというシンプルなゲーム。",
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-tictactoe/ui/TicTacToe.vue")),
    messages: { ja: ja.tictactoe, en: en.tictactoe },
    help: tictactoeHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [tictactoeExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
