// extensions/nonogram/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / rejections。
// 行・列は 0 から数える（画面では 1 から）。
import type { GameHelp, HelpSceneContext } from "@engine/sdk/ui/GameUI";
import type {
  CellRef,
  MarkKind,
  NonogramAction,
  NonogramState,
} from "@engine/ext-nonogram/rules/NonogramRuleset";

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const rowCells = (row: number, cols: number[]): CellRef[] => cols.map((col) => ({ row, col }));
const colCells = (col: number, rows: number[]): CellRef[] => rows.map((row) => ({ row, col }));
const mark = (cells: CellRef[], kind: MarkKind): NonogramAction => ({
  type: "MARK",
  cells,
  mark: kind,
});

/** cells のどれかに kind の印を付ける手か（1 マスずつでも、なぞってまとめてでもよい） */
const marksAmong = (cells: CellRef[], kind: MarkKind) => (a: NonogramAction) =>
  a.type === "MARK" &&
  a.mark === kind &&
  a.cells.every((c) => cells.some((t) => t.row === c.row && t.col === c.col));

/** cells のうち、まだ kind の印になっていないマスをまとめて付ける（チュートリアルの残りを埋める） */
const finish = (cells: CellRef[], kind: MarkKind) => (state: NonogramState) => {
  const ch = kind === "fill" ? "#" : kind === "cross" ? "x" : ".";
  const rest = cells.filter(({ row, col }) => state.grid[row]?.[col] !== ch);
  return rest.length ? [mark(rest, kind)] : [];
};

// ハート（5×5）: 2・3 行目はヒントが 5 なので全部塗る。すると 1 列目（ヒント 2）は残りが空く
const HEART_ROW_2 = rowCells(1, range(0, 4));
const HEART_ROW_3 = rowCells(2, range(0, 4));
const HEART_COL_1_REST = colCells(0, [0, 3, 4]);

const heart = (ctx: HelpSceneContext<NonogramState>) => ctx.start({ puzzleId: "heart" });

/** ハートの 2・3 行目を塗った局面 */
function heartFilled(ctx: HelpSceneContext<NonogramState>): NonogramState {
  const state = heart(ctx);
  state.grid = state.grid.map((row, r) => (r === 1 || r === 2 ? "#####" : row));
  return state;
}

// りんご（10×10）の 4 行目はヒントが 8。どう置いても 3〜8 マス目は塗られる（重なり）
const APPLE_OVERLAP = rowCells(3, range(2, 7));

export const nonogramHelp: GameHelp<NonogramState, NonogramAction> = {
  icons: { tips: "mdi-lightbulb-on-outline" },
  diagrams: {
    full: { setup: heart, hint: mark(HEART_ROW_2, "fill") },
    cross: { setup: heartFilled, hint: mark(HEART_COL_1_REST, "cross") },
    overlap: {
      setup: (ctx) => ctx.start({ puzzleId: "apple" }),
      hint: mark(APPLE_OVERLAP, "fill"),
    },
  },
  tutorials: {
    basics: {
      setup: heart,
      steps: [
        { id: "intro" },
        {
          id: "fullRow",
          expect: marksAmong(HEART_ROW_2, "fill"),
          reply: finish(HEART_ROW_2, "fill"),
          hint: mark(HEART_ROW_2, "fill"),
        },
        {
          id: "fullRow2",
          expect: marksAmong(HEART_ROW_3, "fill"),
          reply: finish(HEART_ROW_3, "fill"),
          hint: mark(HEART_ROW_3, "fill"),
        },
        {
          id: "cross",
          expect: marksAmong(HEART_COL_1_REST, "cross"),
          reply: finish(HEART_COL_1_REST, "cross"),
          hint: mark(HEART_COL_1_REST, "cross"),
        },
      ],
    },
  },
};
