// @engine/ext-sudoku のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { SudokuRuleset } from "@engine/ext-sudoku/rules/SudokuRuleset";
import { sudokuBoardOption } from "@engine/ext-sudoku/rules/options";
import { sudokuHelp } from "@engine/ext-sudoku/help";
import ja from "@engine/ext-sudoku/locales/ja.json";
import en from "@engine/ext-sudoku/locales/en.json";

const sudokuExtension = defineGameExtension({
  type: "sudoku",
  version: "1.0.0",
  name: "Sudoku",
  ruleset: new SudokuRuleset(),
  minPlayers: 1,
  maxPlayers: 1,
  description: "古典的な数独パズル。",
  emoji: "🔢",
  rules: "9x9のマス目に1から9の数字を、各行、各列、3x3のブロックで重複しないように配置します。",
  createOptions: { initialBoard: sudokuBoardOption },
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-sudoku/ui/Sudoku.vue")),
    messages: { ja: ja.sudoku, en: en.sudoku },
    help: sudokuHelp,
    // 部屋を作る直前に問題を生成して initialBoard に入れる
    prepareCreateOptions: async () => {
      const { generatePuzzle } = await import("@engine/ext-sudoku/ui/sudokuGenerator");
      return { initialBoard: generatePuzzle("medium") };
    },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [sudokuExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
