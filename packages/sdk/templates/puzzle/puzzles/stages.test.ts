// ステージ集のテスト: 全部のステージが解けて、最短手数が par と同じこと。段はやさしい順に並ぶこと
import { describe, expect, it } from "bun:test";
import { parseStage } from "../rules";
import { solve } from "./solver";
import { SLIDE_STAGES } from "./stages";

const TIER_ORDER = ["easy", "normal", "hard"];

describe("SLIDE_STAGES", () => {
  it("id は重ならず、段はやさしい順に並ぶ", () => {
    expect(new Set(SLIDE_STAGES.map((s) => s.id)).size).toBe(SLIDE_STAGES.length);
    const ranks = SLIDE_STAGES.map((s) => TIER_ORDER.indexOf(s.tier));
    expect(ranks.every((r) => r >= 0)).toBe(true);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it("どのステージも解けて、最短手数が par と同じ（石と的の数も同じ）", () => {
    for (const def of SLIDE_STAGES) {
      const { stage, stones } = parseStage(def);
      expect({ id: def.id, stones: stones.length }).toEqual({
        id: def.id,
        stones: stage.targets.length,
      });
      expect({ id: def.id, par: solve(stage, stones)?.length }).toEqual({
        id: def.id,
        par: def.par,
      });
    }
  });
});
