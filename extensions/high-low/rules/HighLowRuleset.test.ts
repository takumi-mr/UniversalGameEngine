import { expect, test, describe } from "bun:test";
import {
  HighLowRuleset as RealHighLowRuleset,
  secretDeck,
} from "@engine/ext-high-low/rules/HighLowRuleset";
import { withTestRng } from "@engine/shared/testing/withTestRng";
import { createTestMatch } from "@engine/extension-builder/testing";

// ルールセットを直接呼ぶテストなので、固定シードの RNG を補う
const HighLowRuleset = withTestRng(RealHighLowRuleset);

describe("HighLowRuleset", () => {
  test("getInitialState should return correct initial state", () => {
    const state = HighLowRuleset.getInitialState();
    expect(state.status).toBe("WAITING");
    expect(state.deck.value.length).toBe(0);
    expect(state.currentTurn).toBe(1);
    expect(state.scores).toEqual({ 1: 0, 2: 0 });
  });

  test("isValidAction should validate guessing in turn", () => {
    let state = HighLowRuleset.getInitialState();
    state.players = { 1: "p1", 2: "p2" };

    // Cannot guess before START
    expect(
      HighLowRuleset.isValidAction(state, {
        type: "GUESS",
        choice: "HIGH",
        playerId: "p1",
      }),
    ).toBe(false);

    // START is valid in WAITING
    expect(HighLowRuleset.isValidAction(state, { type: "START", playerId: "p1" })).toBe(true);

    // PLAYING state
    state = HighLowRuleset.reduce(state, { type: "START", playerId: "p1" });
    expect(state.status).toBe("PLAYING");

    // Only current turn player can guess
    expect(
      HighLowRuleset.isValidAction(state, {
        type: "GUESS",
        choice: "HIGH",
        playerId: "p1",
      }),
    ).toBe(true);
    expect(
      HighLowRuleset.isValidAction(state, {
        type: "GUESS",
        choice: "HIGH",
        playerId: "p2",
      }),
    ).toBe(false);
  });

  test("reduce should handle guessing and scoring", () => {
    let state = HighLowRuleset.getInitialState();
    state.players = { 1: "p1", 2: "p2" };
    state = HighLowRuleset.reduce(state, { type: "START", playerId: "p1" });

    // Mock current situation
    state.baseCard = { suit: "♠", rank: 7 };
    state.deck = secretDeck([{ suit: "♥", rank: 10 }]); // Higher than 7

    const nextState = HighLowRuleset.reduce(state, {
      type: "GUESS",
      choice: "HIGH",
      playerId: "p1",
    });

    expect(nextState.scores[1]).toBe(1);
    expect(nextState.currentTurn).toBe(2);
    expect(nextState.baseCard?.rank).toBe(10);
    expect(nextState.round).toBe(2);
  });

  test("checkWinCondition should detect win by score", () => {
    const state = HighLowRuleset.getInitialState();
    state.scores = { 1: 5, 2: 0 };
    expect(HighLowRuleset.checkWinCondition(state).isFinished).toBe(true);
    expect(HighLowRuleset.checkWinCondition(state).message).toContain("Player 1 Wins");

    state.scores = { 1: 0, 2: 0 };
    state.deck = secretDeck([]);
    expect(HighLowRuleset.checkWinCondition(state).isFinished).toBe(true);
    expect(HighLowRuleset.checkWinCondition(state).message).toContain("Deck out");
  });
});

describe("HighLowRuleset（1 人で遊ぶ）", () => {
  test("手番は自分に残り、終局まで指せる（空席に手番を回して止まらない）", () => {
    const match = createTestMatch(RealHighLowRuleset, { players: ["solo"], seed: "solo" });
    match.act("solo", { type: "GUESS", choice: "HIGH" });
    expect(match.activePlayers).toEqual(["solo"]);
    match.playRandom();
    expect(match.finished).toBe(true);
    const result = match.result;
    // 5 点に届けば勝ち、届かず山札が尽きれば勝者なし
    expect(result.winnerIds).toEqual(match.state.scores[1] >= 5 ? ["solo"] : []);
  });

  test("山札が尽きて 5 点に届いていなければ勝者なし", () => {
    const state = {
      ...RealHighLowRuleset.getInitialState(),
      status: "PLAYING" as const,
      players: { 1: "solo", 2: null },
      scores: { 1: 3, 2: 0 },
      deck: secretDeck([]),
    };
    expect(RealHighLowRuleset.checkWinCondition(state)).toMatchObject({
      isFinished: true,
      winnerIds: [],
    });
  });
});
