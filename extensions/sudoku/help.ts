// extensions/sudoku/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / rejections。
// 問題はよく知られた例題（0 は空きマス）。行・列は 0 から数える（画面では 1 から）。
import type { GameHelp, HelpSceneContext } from "@engine/sdk/ui/GameUI";
import type { SudokuAction, SudokuState } from "@engine/ext-sudoku/rules/SudokuRuleset";

export const EXAMPLE_PUZZLE = [
  "530070000",
  "600195000",
  "098000060",
  "800060003",
  "400803001",
  "700020006",
  "060000280",
  "000419005",
  "000080079",
].map((row) => [...row].map(Number));

const place = (row: number, col: number, value: number): SudokuAction => ({
  type: "PLACE_NUMBER",
  row,
  col,
  value,
});
const isPlace = (row: number, col: number, value: number) => (a: SudokuAction) =>
  a.type === "PLACE_NUMBER" && a.row === row && a.col === col && a.value === value;

const example = {
  setup: (ctx: HelpSceneContext<SudokuState>) => ctx.start({ initialBoard: EXAMPLE_PUZZLE }),
};

export const sudokuHelp: GameHelp<SudokuState, SudokuAction> = {
  icons: { tips: "mdi-lightbulb-on-outline" },
  diagrams: {
    // まんなかのマスは 5 しか入らない（ネイキッドシングル）
    naked: { ...example, hint: place(4, 4, 5) },
    // 上段まんなかのブロックで 8 が入るのはここだけ（ヒドゥンシングル）
    hidden: { ...example, hint: place(0, 5, 8) },
  },
  tutorials: {
    singles: {
      ...example,
      steps: [
        { id: "intro" },
        { id: "naked", expect: isPlace(4, 4, 5), hint: place(4, 4, 5) },
        { id: "hidden", expect: isPlace(0, 5, 8), hint: place(0, 5, 8) },
      ],
    },
  },
};
