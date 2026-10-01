// extensions/minesweeper/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / tutorials / roomRules / rejections。
// 4×4 の盤で、右上の 2 マスだけが閉じている（地雷は右から 1 列目・上から 2 段目の 1 個）。
import { createSecret } from "@engine/sdk";
import type { GameHelp, HelpRoomRule } from "@engine/sdk/ui/GameUI";
import type {
  MinesweeperAction,
  MinesweeperState,
} from "@engine/ext-minesweeper/rules/MinesweeperRuleset";

const SIZE = 4;
const MINE = { row: 1, col: 3 };
const CLOSED = [MINE, { row: 0, col: 3 }];

/** 地雷 1 個の 4×4 の盤を、閉じたマス（CLOSED）以外を開けた状態で作る */
function lesson(state: MinesweeperState): MinesweeperState {
  const isMine = (r: number, c: number) => r === MINE.row && c === MINE.col;
  state.board = Array.from({ length: SIZE }, (_, r) =>
    Array.from({ length: SIZE }, (_, c) => {
      let neighborMines = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if ((dr || dc) && isMine(r + dr, c + dc)) neighborMines++;
        }
      }
      const closed = CLOSED.some((p) => p.row === r && p.col === c);
      return {
        isRevealed: !closed,
        isFlagged: false,
        // 開いたマスは全員に見える（ゲーム中と同じ）
        secret: createSecret({ isMine: isMine(r, c), neighborMines }, closed ? [] : ["*"], {
          isMine: false,
          neighborMines: 0,
        }),
      };
    }),
  );
  state.isInitialized = true;
  return state;
}

const start = { rows: SIZE, cols: SIZE, mineCount: 1 };
const at = (type: MinesweeperAction["type"], row: number, col: number): MinesweeperAction => ({
  type,
  row,
  col,
});
const is = (type: MinesweeperAction["type"], row: number, col: number) => (a: MinesweeperAction) =>
  a.type === type && a.row === row && a.col === col;

export const minesweeperHelp: GameHelp<MinesweeperState, MinesweeperAction> = {
  icons: { tips: "mdi-lightbulb-on-outline" },
  roomRules: (state): HelpRoomRule[] => [
    { key: "board", params: { rows: state.rows, cols: state.cols, mines: state.mineCount } },
  ],
  diagrams: {
    lesson: { setup: (ctx) => lesson(ctx.start(start)), hint: at("FLAG", MINE.row, MINE.col) },
  },
  tutorials: {
    basics: {
      setup: (ctx) => lesson(ctx.start(start)),
      steps: [
        { id: "intro" },
        {
          id: "flag",
          expect: is("FLAG", MINE.row, MINE.col),
          hint: at("FLAG", MINE.row, MINE.col),
        },
        { id: "open", expect: is("REVEAL", 0, 3), hint: at("REVEAL", 0, 3) },
      ],
    },
  },
};
