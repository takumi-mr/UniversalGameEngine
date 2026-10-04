// extensions/twin-mirror/puzzles/stages.test.ts
// 組み込みのステージ集の検査: 盤が難易度の大きさ・解ける・最短手数が難易度の範囲に入り、難易度の中でやさしい順に並ぶ。
import { describe, expect, test } from "bun:test";
import { TWIN_MIRROR_CATALOG } from "@engine/ext-twin-mirror/puzzles/catalog";
import { parseStage, solve } from "@engine/ext-twin-mirror/rules/board";
import ja from "@engine/ext-twin-mirror/locales/ja.json";
import en from "@engine/ext-twin-mirror/locales/en.json";

const { tiers, stages } = TWIN_MIRROR_CATALOG;
const parOf = (rows: string[]) => {
  const s = parseStage(rows);
  return solve(s.board, s.start, s.goals)?.moves;
};

describe("ふたご鏡のステージ集", () => {
  test("id は一意で、どの難易度にもステージがある", () => {
    expect(new Set(stages.map((s) => s.id)).size).toBe(stages.length);
    for (const t of tiers) expect(stages.some((s) => s.tier === t.id)).toBe(true);
    for (const s of stages) expect(tiers.map((t) => t.id)).toContain(s.tier);
  });

  for (const s of stages) {
    test(`${s.id}: 難易度の大きさで、解けて、最短手数が範囲に入る`, () => {
      const tier = tiers.find((t) => t.id === s.tier)!;
      const { board } = parseStage(s.rows);
      expect([board.width, board.height]).toEqual([tier.width, tier.height]);
      const par = parOf(s.rows);
      expect(par).toBeGreaterThanOrEqual(tier.minMoves);
      expect(par).toBeLessThanOrEqual(tier.maxMoves);
    });
  }

  test("難易度の中では最短手数が減らない（やさしい順）", () => {
    for (const t of tiers) {
      const pars = stages.filter((s) => s.tier === t.id).map((s) => parOf(s.rows)!);
      expect(pars).toEqual([...pars].sort((x, y) => x - y));
    }
  });

  test("全ロケールに難易度の名前がある", () => {
    for (const m of [ja.twin_mirror, en.twin_mirror]) {
      for (const t of tiers) expect(m.tiers).toHaveProperty(t.id);
    }
  });
});
