// extensions/nonogram/puzzles/catalog.test.ts
// 組み込みの問題集の検査: 大きさが難易度どおり・答えが 1 つ（ライン解法だけで解ける）・題名がそろっている。
import { describe, expect, test } from "bun:test";
import { NONOGRAM_CATALOG } from "@engine/ext-nonogram/puzzles/catalog";
import { cluesOf } from "@engine/ext-nonogram/rules/clues";
import { solveByLines } from "@engine/ext-nonogram/rules/lineSolver";
import { MAX_SIZE } from "@engine/ext-nonogram/rules/NonogramRuleset";
import ja from "@engine/ext-nonogram/locales/ja.json";
import en from "@engine/ext-nonogram/locales/en.json";

const { tiers, puzzles } = NONOGRAM_CATALOG;

describe("ノノグラムの問題集", () => {
  test("問題の id は一意で、難易度は実在し、どの難易度にも問題がある", () => {
    expect(new Set(puzzles.map((p) => p.id)).size).toBe(puzzles.length);
    const tierIds = new Set(tiers.map((t) => t.id));
    for (const p of puzzles) expect(tierIds.has(p.tier)).toBe(true);
    for (const t of tiers) expect(puzzles.some((p) => p.tier === t.id)).toBe(true);
  });

  test("難易度はやさしい順に大きくなり、盤の上限を超えない", () => {
    for (let i = 1; i < tiers.length; i++) {
      expect(tiers[i]!.width * tiers[i]!.height).toBeGreaterThan(
        tiers[i - 1]!.width * tiers[i - 1]!.height,
      );
    }
    for (const t of tiers) expect(Math.max(t.width, t.height)).toBeLessThanOrEqual(MAX_SIZE);
  });

  for (const p of puzzles) {
    test(`${p.id}: 難易度の大きさで、"#" と "." だけで書かれ、答えが 1 つに決まる`, () => {
      const tier = tiers.find((t) => t.id === p.tier)!;
      expect(p.picture).toHaveLength(tier.height);
      for (const row of p.picture) expect(row).toMatch(new RegExp(`^[#.]{${tier.width}}$`));
      expect(solveByLines(cluesOf(p.picture))).toMatchObject({ solved: true });
    });
  }

  test("全ロケールに問題と難易度の名前がある", () => {
    for (const messages of [ja.nonogram, en.nonogram]) {
      for (const p of puzzles) expect(messages.puzzles).toHaveProperty(p.id);
      for (const t of tiers) expect(messages.tiers).toHaveProperty(t.id);
    }
  });
});
