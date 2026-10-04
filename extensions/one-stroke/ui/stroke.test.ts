// extensions/one-stroke/ui/stroke.test.ts
import { describe, expect, test } from "bun:test";
import { parseGrid } from "@engine/ext-one-stroke/rules/grid";
import { beginTrace, traceAction, traceTo } from "@engine/ext-one-stroke/ui/stroke";

// 0 1  2  3
// 4 # 6  7
// 8 9 10 11
const g = parseGrid(["S...", ".#..", "...."]);

describe("なぞり（trace）", () => {
  test("線の上のマスから始めるとそこまで戻り、となりの空きマスなら 1 マスのばす。離れたマスは無視", () => {
    expect(beginTrace(g, [0, 1, 2], 1)).toEqual([0, 1]);
    expect(beginTrace(g, [0, 1, 2], 3)).toEqual([0, 1, 2, 3]);
    expect(beginTrace(g, [0, 1, 2], 8)).toBeUndefined();
  });

  test("となりへのばし、1 つ前へ戻り、通ったマスへ入るとそこまで戻る", () => {
    let t = traceTo(g, [0], 1);
    t = traceTo(g, t, 2);
    expect(t).toEqual([0, 1, 2]);
    expect(traceTo(g, t, 1)).toEqual([0, 1]);
    expect(traceTo(g, t, 0)).toEqual([0]);
  });

  test("マスを飛ばしたら、まっすぐ空いているときだけ間も埋める", () => {
    expect(traceTo(g, [0], 3)).toEqual([0, 1, 2, 3]);
    expect(traceTo(g, [0], 8)).toEqual([0, 4, 8]);
    // 間に通れないマス
    expect(traceTo(g, [4], 6)).toEqual([4]);
    // ななめは無視
    expect(traceTo(g, [0], 6)).toEqual([0]);
  });

  test("元の線と比べて DRAW を作る", () => {
    expect(traceAction([0, 1], [0, 1, 2, 3])).toEqual({ keep: 2, cells: [2, 3] });
    expect(traceAction([0, 1, 2], [0, 1])).toEqual({ keep: 2, cells: [] });
    expect(traceAction([0, 1, 2], [0, 4])).toEqual({ keep: 1, cells: [4] });
    expect(traceAction([0, 1], [0, 1])).toBeUndefined();
  });
});
