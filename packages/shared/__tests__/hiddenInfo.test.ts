// packages/shared/__tests__/hiddenInfo.test.ts
// 手札・山札・正解などの秘匿情報が Secret<T> で包まれ、getMaskedState で他人・観戦者から隠れることを検証する。
import { describe, it, expect } from "bun:test";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import {
  HighLowRuleset,
  type HighLowState,
  type HighLowAction,
} from "@engine/ext-high-low/rules/HighLowRuleset";
import {
  TexasHoldemRuleset,
  type TexasHoldemState,
  type TexasHoldemAction,
} from "@engine/ext-texas-holdem/rules/TexasHoldemRuleset";
import type { Masked } from "@engine/sdk";

const seeded = { clientSeed: "hidden-info", serverSeed: "hidden-info-server" };

describe("TexasHoldem", () => {
  it("自分の手札だけ見え、相手の手札と山札は伏せ札になること", () => {
    const engine = new UniversalEngine<TexasHoldemState, TexasHoldemAction>(
      TexasHoldemRuleset,
      seeded,
    );
    engine.dispatch({ type: "JOIN", playerId: "a" });
    engine.dispatch({ type: "JOIN", playerId: "b" });
    expect(engine.dispatch({ type: "START", playerId: "a" })).toBe(true);
    const full = engine.getState();
    expect(full.status).toBe("PLAYING");
    expect(full.hands.a!.value.length).toBe(2);

    const forA = engine.getMaskedState("a") as unknown as Masked<TexasHoldemState>;
    expect(forA.hands.a).toEqual(full.hands.a!.value);
    expect(forA.hands.b).toEqual(["?", "?"]);
    expect(forA.deck).not.toContain(full.deck.value[0]);

    const forSpectator = engine.getMaskedState("SPECTATOR") as unknown as Masked<TexasHoldemState>;
    expect(forSpectator.hands.a).toEqual(["?", "?"]);
    expect(forSpectator.hands.b).toEqual(["?", "?"]);
    expect(JSON.stringify(forSpectator)).not.toContain(JSON.stringify(full.hands.a!.value));
  });
});

describe("HighLow", () => {
  it("山札は誰にも見えず、枚数だけ分かること", () => {
    const engine = new UniversalEngine<HighLowState, HighLowAction>(HighLowRuleset, seeded);
    engine.dispatch({ type: "JOIN", playerId: "p1" });
    engine.dispatch({ type: "JOIN", playerId: "p2" });
    expect(engine.dispatch({ type: "START", playerId: "p1" })).toBe(true);
    const full = engine.getState();
    expect(full.deck.value.length).toBe(51);

    for (const viewer of ["p1", "p2", "SPECTATOR"]) {
      const masked = engine.getMaskedState(viewer) as unknown as Masked<HighLowState>;
      expect(masked.deck, viewer).toEqual(Array(51).fill("?"));
    }

    // 次のカードを知らなくても GUESS は進み、山札が減る
    expect(engine.dispatch({ type: "GUESS", choice: "HIGH", playerId: "p1" })).toBe(true);
    expect(engine.getState().deck.value.length).toBe(50);
    expect(engine.getState().lastResultCard).not.toBeNull();
  });
});
