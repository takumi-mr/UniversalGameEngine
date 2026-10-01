// extensions/sudoku/rules/SudokuRuleset.test.ts
import { describe, expect, test } from "bun:test";
import { SudokuRuleset, type SudokuAction } from "@engine/ext-sudoku/rules/SudokuRuleset";
import { EXAMPLE_PUZZLE } from "@engine/ext-sudoku/help";

const ruleset = new SudokuRuleset();
const state = {
  ...ruleset.getInitialState({ initialBoard: EXAMPLE_PUZZLE }),
  status: "PLAYING" as const,
};
const place = (row: number, col: number, value: number): SudokuAction => ({
  type: "PLACE_NUMBER",
  row,
  col,
  value,
});

describe("SudokuRuleset: 拒否の理由（explainInvalidAction）", () => {
  test("問題の数字・行・列・ブロックの重なり", () => {
    expect(ruleset.explainInvalidAction(state, place(0, 0, 1))).toEqual({ code: "FIXED_CELL" });
    // 1 行目には 5 がある
    expect(ruleset.explainInvalidAction(state, place(0, 2, 5))).toEqual({
      code: "DUPLICATE_ROW",
      params: { value: 5 },
    });
    // 3 列目には 8 がある（3 行目）
    expect(ruleset.explainInvalidAction(state, place(0, 2, 8))).toEqual({
      code: "DUPLICATE_COLUMN",
      params: { value: 8 },
    });
    // 左上のブロックには 6 がある（2 行目・1 列目）が、1 行目・3 列目には無い
    expect(ruleset.explainInvalidAction(state, place(0, 2, 6))).toEqual({
      code: "DUPLICATE_BLOCK",
      params: { value: 6 },
    });
    expect(ruleset.isValidAction(state, place(4, 4, 5))).toBe(true);
    expect(ruleset.explainInvalidAction(state, place(4, 4, 5))).toBeUndefined();
  });
});
