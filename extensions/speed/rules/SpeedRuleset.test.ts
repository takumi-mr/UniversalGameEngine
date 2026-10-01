// extensions/speed/rules/SpeedRuleset.test.ts
import { describe, expect, test } from "bun:test";
import { createSecret } from "@engine/sdk";
import { SpeedRuleset, type SpeedState } from "@engine/ext-speed/rules/SpeedRuleset";

const state: SpeedState = {
  ...SpeedRuleset.getInitialState({ playerIds: ["a", "b"] }),
  status: "PLAYING",
  hands: { a: createSecret(["7S", "AH", "5D"], ["a"]), b: createSecret(["2C"], ["b"]) },
  centerPiles: ["6H", "KD"],
};
const play = (card: string, pileIndex: number) => ({
  type: "PLAY" as const,
  playerId: "a",
  card,
  pileIndex,
});

describe("SpeedRuleset: 拒否の理由（explainInvalidAction）", () => {
  test("持っていないカード・つながらないカード", () => {
    expect(SpeedRuleset.explainInvalidAction!(state, play("2C", 0))).toEqual({
      code: "NOT_IN_HAND",
    });
    expect(SpeedRuleset.explainInvalidAction!(state, play("7S", 1))).toEqual({
      code: "NOT_ADJACENT",
    });
    // 6 の隣は 5 と 7、K の隣は Q と A
    expect(SpeedRuleset.isValidAction(state, play("5D", 0))).toBe(true);
    expect(SpeedRuleset.isValidAction(state, play("AH", 1))).toBe(true);
    expect(SpeedRuleset.explainInvalidAction!(state, play("AH", 1))).toBeUndefined();
  });
});
