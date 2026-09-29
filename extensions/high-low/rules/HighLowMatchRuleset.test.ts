// extensions/high-low/rules/HighLowMatchRuleset.test.ts
import { describe, it, expect } from "bun:test";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import type { Masked } from "@engine/sdk";
import { secretDeck, type Card } from "@engine/ext-high-low/rules/HighLowRuleset";
import {
  HighLowMatchRuleset,
  type HighLowMatchAction,
  type HighLowMatchOptions,
  type HighLowMatchState,
} from "@engine/ext-high-low/rules/HighLowMatchRuleset";
import { HighLowMatchDeterminizer } from "@engine/ext-high-low/ai/HighLowMatchDeterminizer";

type Engine = UniversalEngine<HighLowMatchState, HighLowMatchAction>;
const S = (e: Engine) => e.getState();

function started(options: HighLowMatchOptions = {}, seed = "highlow-match"): Engine {
  const engine: Engine = new UniversalEngine<HighLowMatchState, HighLowMatchAction>(
    HighLowMatchRuleset,
    {
      clientSeed: seed,
      serverSeed: seed,
      ...options,
    },
  );
  engine.dispatch({ type: "JOIN", playerId: "a" });
  engine.dispatch({ type: "JOIN", playerId: "b" });
  expect(engine.dispatch({ type: "START", playerId: "a" })).toBe(true);
  return engine;
}

/**
 * 手番の人が当てて 1 点取るように、次に引くカードと基準のカードを差し替える
 * （山札は末尾から引かれる）
 */
function scoreFor(engine: Engine) {
  const s = structuredClone(S(engine));
  const deck = [...s.game.deck.value];
  const next: Card = { suit: "♠", rank: 13 };
  deck[deck.length - 1] = next;
  s.game.deck = secretDeck(deck);
  s.game.baseCard = { suit: "♥", rank: 2 };
  engine.loadState(s, engine.getReplayData());
  const actor = S(engine).activePlayers![0]!;
  expect(engine.dispatch({ type: "GUESS", choice: "HIGH", playerId: actor })).toBe(true);
  return actor;
}

/** player が 5 点取るまで、その人だけが得点するように進める（相手の手番は外させる） */
function winGameFor(engine: Engine, player: string) {
  const gameNumber = S(engine).gameNumber;
  while (S(engine).gameNumber === gameNumber && S(engine).status === "PLAYING") {
    const actor = S(engine).activePlayers![0]!;
    if (actor === player) {
      scoreFor(engine);
    } else {
      const s = structuredClone(S(engine));
      const deck = [...s.game.deck.value];
      deck[deck.length - 1] = { suit: "♠", rank: 1 };
      s.game.deck = secretDeck(deck);
      s.game.baseCard = { suit: "♥", rank: 7 };
      engine.loadState(s, engine.getReplayData());
      expect(engine.dispatch({ type: "GUESS", choice: "HIGH", playerId: actor })).toBe(true);
    }
  }
}

describe("HighLowMatchRuleset", () => {
  it("2 人そろうと第 1 ゲームを配り、1 人目が先手になる", () => {
    const s = S(started());
    expect(s.status).toBe("PLAYING");
    expect(s.gameNumber).toBe(1);
    expect(s.wins).toEqual({ a: 0, b: 0 });
    expect(s.targetWins).toBe(2);
    expect(s.game.players).toEqual({ 1: "a", 2: "b" });
    expect(s.activePlayers).toEqual(["a"]);
    expect(s.game.deck.value).toHaveLength(51);
  });

  it("1 人では開始できない", () => {
    const engine: Engine = new UniversalEngine<HighLowMatchState, HighLowMatchAction>(
      HighLowMatchRuleset,
      {},
    );
    engine.dispatch({ type: "JOIN", playerId: "a" });
    expect(HighLowMatchRuleset.isValidAction(S(engine), { type: "START", playerId: "a" })).toBe(
      false,
    );
  });

  it("ゲームに勝つと勝ち数が増え、先手を交代して次のゲームが始まる", () => {
    const engine = started();
    expect(scoreFor(engine)).toBe("a");
    expect(S(engine).game.scores[1]).toBe(1);

    winGameFor(engine, "a");
    const s = S(engine);
    expect(s.status).toBe("PLAYING");
    expect(s.wins).toEqual({ a: 1, b: 0 });
    expect(s.gameNumber).toBe(2);
    expect(s.lastGame).toMatchObject({ gameNumber: 1, winnerId: "a", scores: { a: 5, b: 0 } });
    // 第 2 ゲームは b が先手（HighLow の Player 1）
    expect(s.game.players).toEqual({ 1: "b", 2: "a" });
    expect(s.game.scores).toEqual({ 1: 0, 2: 0 });
    expect(s.activePlayers).toEqual(["b"]);
  });

  it("先に targetWins 勝した人が試合の勝者になる", () => {
    const engine = started({ targetWins: 2 });
    winGameFor(engine, "b");
    winGameFor(engine, "a");
    expect(S(engine).wins).toEqual({ a: 1, b: 1 });
    expect(S(engine).status).toBe("PLAYING");
    winGameFor(engine, "a");

    const s = S(engine);
    expect(s.status).toBe("FINISHED");
    expect(s.winnerIds).toEqual(["a"]);
    expect(s.wins).toEqual({ a: 2, b: 1 });
    expect(s.gameNumber).toBe(3);
    expect(HighLowMatchRuleset.getLegalActions(s, "a")).toEqual([]);
  });

  it("山札切れの同点は引き分けとして数えない", () => {
    const engine = started();
    const s = structuredClone(S(engine));
    s.game.deck = secretDeck([{ suit: "♠", rank: 7 }]);
    s.game.baseCard = { suit: "♥", rank: 7 };
    engine.loadState(s, engine.getReplayData());
    expect(engine.dispatch({ type: "GUESS", choice: "HIGH", playerId: "a" })).toBe(true);

    const next = S(engine);
    expect(next.wins).toEqual({ a: 0, b: 0 });
    expect(next.lastGame?.winnerId).toBeNull();
    expect(next.gameNumber).toBe(2);
  });

  it("山札はマスクされ、決定化で同じ枚数に埋め直せる", () => {
    const engine = started();
    const view = engine.getMaskedState("a") as unknown as Masked<HighLowMatchState>;
    expect(view.game.deck).toEqual(Array(51).fill("?"));

    const filled = new HighLowMatchDeterminizer().determinize(
      view as unknown as HighLowMatchState,
      "a",
      new MersenneTwisterRNG(1),
    );
    expect(filled.game.deck.value).toHaveLength(51);
    expect(filled.wins).toEqual(view.wins);
  });

  it("合法手をランダムに選び続けると、いずれ試合が終わる", () => {
    const engine = started({ targetWins: 3 });
    const rng = new MersenneTwisterRNG(3);
    for (let step = 0; step < 2000 && S(engine).status === "PLAYING"; step++) {
      const actor = S(engine).activePlayers![0]!;
      const legal = HighLowMatchRuleset.getLegalActions(S(engine), actor);
      expect(engine.dispatch(legal[rng.nextInt(0, legal.length - 1)]!)).toBe(true);
    }
    const s = S(engine);
    expect(s.status).toBe("FINISHED");
    expect(s.wins[s.winnerIds![0]!]).toBe(3);
  });
});
