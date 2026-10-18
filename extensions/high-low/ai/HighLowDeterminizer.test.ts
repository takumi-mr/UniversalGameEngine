import { describe, expect, it } from "bun:test";
import type { Card, HighLowState } from "@engine/ext-high-low/rules/HighLowRuleset";
import { HighLowDeterminizer } from "@engine/ext-high-low/ai/HighLowDeterminizer";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import type { Masked } from "@engine/sdk";

/** 山札は Secret<Card[]> なので、マスク済み状態では枚数分の "?" に展開されている */
const masked = (state: Masked<HighLowState>) => state as unknown as HighLowState;

function maskedState(
  deckSize: number,
  baseCard: Card | null,
  lastResultCard: Card | null = null,
): HighLowState {
  return masked({
    status: "PLAYING",
    deck: Array.from({ length: deckSize }, () => "?"),
    currentTurn: 1,
    baseCard,
    lastGuess: null,
    lastResultCard,
    scores: { 1: 0, 2: 0 },
    round: 1,
    players: { 1: "ai", 2: "human" },
    activePlayers: ["ai"],
  });
}

const cardKey = (c: Card) => `${c.suit}${c.rank}`;

describe("HighLowDeterminizer", () => {
  const rng = new MersenneTwisterRNG(1);
  const determinizer = new HighLowDeterminizer();

  it("keeps the deck size and fills it with real cards", () => {
    const result = determinizer.determinize(maskedState(30, { suit: "♠", rank: 2 }), "ai", rng);

    expect(result.deck.value).toHaveLength(30);
    for (const card of result.deck.value) {
      expect(["♠", "♥", "♦", "♣"]).toContain(card.suit);
      expect(card.rank).toBeGreaterThanOrEqual(1);
      expect(card.rank).toBeLessThanOrEqual(13);
    }
  });

  it("excludes visible cards and never duplicates a card", () => {
    const base = { suit: "♠", rank: 2 } as const;
    const last = { suit: "♥", rank: 11 } as const;
    // 52 - 2 枚 = 50 枚が上限なので、全て引かせて重複が無いことを確かめる
    const result = determinizer.determinize(maskedState(50, base, last), "ai", rng);

    const keys = result.deck.value.map(cardKey);
    expect(new Set(keys).size).toBe(50);
    expect(keys).not.toContain(cardKey(base));
    expect(keys).not.toContain(cardKey(last));
  });

  it("does not mutate the masked state", () => {
    const state = maskedState(10, { suit: "♦", rank: 7 });
    const before = structuredClone(state);
    determinizer.determinize(state, "ai", rng);
    expect(state).toEqual(before);
  });

  it("re-samples the deck on every call", () => {
    const state = maskedState(30, { suit: "♣", rank: 5 });
    const first = determinizer.determinize(state, "ai", rng).deck.value.map(cardKey).join(",");
    const second = determinizer.determinize(state, "ai", rng).deck.value.map(cardKey).join(",");
    expect(first).not.toBe(second);
  });
});
