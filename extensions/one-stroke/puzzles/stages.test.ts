// extensions/one-stroke/puzzles/stages.test.ts
// 組み込みのステージ集の検査: 盤が難易度の大きさ以下・用意した解で解ける・難易度の名前がそろっている。
import { describe, expect, test } from "bun:test";
import { ONE_STROKE_CATALOG } from "@engine/ext-one-stroke/puzzles/catalog";
import { isComplete, parseGrid, pathOf } from "@engine/ext-one-stroke/rules/grid";
import { MAX_CELLS } from "@engine/ext-one-stroke/rules/OneStrokeRuleset";
import ja from "@engine/ext-one-stroke/locales/ja.json";
import en from "@engine/ext-one-stroke/locales/en.json";

const { tiers, stages } = ONE_STROKE_CATALOG;

describe("一筆書きのステージ集", () => {
  test("id は一意で、どの難易度にもステージがある", () => {
    expect(new Set(stages.map((s) => s.id)).size).toBe(stages.length);
    for (const t of tiers) expect(stages.some((s) => s.tier === t.id)).toBe(true);
    for (const s of stages) expect(tiers.map((t) => t.id)).toContain(s.tier);
    for (const t of tiers) expect(t.width * t.height).toBeLessThanOrEqual(MAX_CELLS);
  });

  for (const s of stages) {
    test(`${s.id}: 難易度の大きさ以下で、用意した解で全部のマスを通れる`, () => {
      const tier = tiers.find((t) => t.id === s.tier)!;
      const grid = parseGrid(s.rows);
      expect(grid.width).toBeLessThanOrEqual(tier.width);
      expect(grid.height).toBeLessThanOrEqual(tier.height);
      expect(isComplete(grid, pathOf(grid, s.solution))).toBe(true);
    });
  }

  test("全ロケールに難易度の名前がある", () => {
    for (const m of [ja.one_stroke, en.one_stroke]) {
      for (const t of tiers) expect(m.tiers).toHaveProperty(t.id);
    }
  });
});
