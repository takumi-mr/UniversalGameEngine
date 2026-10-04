// extensions/nonogram/ui/stroke.test.ts
import { describe, expect, test } from "bun:test";
import {
  beginStroke,
  extendStroke,
  strokeAction,
  strokeLine,
} from "@engine/ext-nonogram/ui/stroke";

const grid = ["#x...", ".....", "....."];

describe("なぞり（stroke）", () => {
  test("押しただけなら 1 マス。何もしていないマスは塗る", () => {
    const s = beginStroke(grid, { row: 1, col: 1 }, "fill");
    expect(strokeAction(grid, s)).toEqual({ cells: [{ row: 1, col: 1 }], mark: "fill" });
  });

  test("最初に動いた向きに固定され、斜めに動いても線の上に乗る", () => {
    let s = beginStroke(grid, { row: 1, col: 0 }, "fill");
    s = extendStroke(s, { row: 1, col: 2 });
    s = extendStroke(s, { row: 2, col: 4 });
    expect(s.axis).toBe("row");
    expect(strokeLine(s)).toEqual([0, 1, 2, 3, 4].map((col) => ({ row: 1, col })));
  });

  test("付けるなぞりは、押したマスと何もしていないマスだけに付ける（印は上書きしない）", () => {
    let s = beginStroke(grid, { row: 0, col: 4 }, "fill");
    s = extendStroke(s, { row: 0, col: 0 });
    expect(strokeAction(grid, s)).toEqual({
      cells: [2, 3, 4].map((col) => ({ row: 0, col })).reverse(),
      mark: "fill",
    });
  });

  test("押したマスが同じ印なら消すなぞり。同じ印のマスだけ消す", () => {
    const g = ["##x#."];
    let s = beginStroke(g, { row: 0, col: 0 }, "fill");
    s = extendStroke(s, { row: 0, col: 4 });
    expect(strokeAction(g, s)).toEqual({
      cells: [0, 1, 3].map((col) => ({ row: 0, col })),
      mark: "clear",
    });
  });

  test("× の道具で × のマスを押すと消す。変わるマスが無ければ何もしない", () => {
    const s = beginStroke(grid, { row: 0, col: 1 }, "cross");
    expect(strokeAction(grid, s)).toEqual({ cells: [{ row: 0, col: 1 }], mark: "clear" });
    const none = extendStroke(beginStroke(["#x"], { row: 0, col: 1 }, "fill"), {
      row: 0,
      col: 0,
    });
    // 押したマス（×）は塗るが、なぞった先の塗りマスはそのまま
    expect(strokeAction(["#x"], none)).toEqual({ cells: [{ row: 0, col: 1 }], mark: "fill" });
  });
});
