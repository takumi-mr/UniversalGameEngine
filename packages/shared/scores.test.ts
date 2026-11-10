// 利得ベクトル（GameResult.scores / GameRuleset.scoreRange）が、探索・学習・解析・総当たり・適合性テストで使われること。
// 題材は marginGame: どちらを選んでも席 1 が勝つが、BIG は利得が大きい。勝敗だけを見る AI には差が見えない。
import { describe, expect, it } from "bun:test";
import { normalizedUtility, type AnyGameDefinition, type GameResult } from "@engine/sdk";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { MCTSPlayer } from "@engine/shared/ai/AIPlayer/MCTSPlayer";
import { MinimaxPlayer } from "@engine/shared/ai/AIPlayer/MinimaxPlayer";
import { rewardFor, observe } from "@engine/shared/rl/RlEnvironment";
import { analyzeGame, type AnalysisAgent } from "@engine/shared/analysis/gameAnalysis";
import { runTournament } from "@engine/shared/analysis/tournament";
import { runGameConformance } from "@engine/shared/conformance/gameConformance";
import {
  makeMarginGame,
  makeMarginRuleset,
  marginAdapter,
  marginRuleset,
} from "@engine/shared/testing/marginGame";

const range = { min: -5, max: 5 };
const result = (scores: Record<string, number>, winnerIds?: string[]): GameResult => ({
  isFinished: true,
  winnerIds,
  scores,
});

/** 2 人が着席して始まった状態 */
function started(ruleset = marginRuleset) {
  const engine = new UniversalEngine(ruleset as never, { serverSeed: "s", clientSeed: "c" });
  for (const playerId of ["p1", "p2"]) engine.dispatch({ type: "JOIN", playerId });
  engine.dispatch({ type: "START", playerId: "p1" });
  return engine;
}

describe("normalizedUtility", () => {
  it("利得を範囲で 0〜1 に直し、範囲の外は端に丸める", () => {
    const r = result({ a: 5, b: -5, c: 0, d: 99, e: -99 });
    expect(normalizedUtility(r, "a", range)).toBe(1);
    expect(normalizedUtility(r, "b", range)).toBe(0);
    expect(normalizedUtility(r, "c", range)).toBe(0.5);
    expect(normalizedUtility(r, "d", range)).toBe(1);
    expect(normalizedUtility(r, "e", range)).toBe(0);
  });

  it("利得か範囲が無ければ、勝者から勝ち 1・引き分け 0.5・負け 0（今までどおり）", () => {
    const winners = { isFinished: true, winnerIds: ["a"] };
    expect(normalizedUtility(winners, "a")).toBe(1);
    expect(normalizedUtility(winners, "b")).toBe(0);
    expect(normalizedUtility({ isFinished: true, winnerIds: [] }, "a")).toBe(0.5);
    // 利得があっても範囲が無ければ使わない
    expect(normalizedUtility(result({ a: 5 }, ["b"]), "a")).toBe(0);
    // 範囲が壊れている（min >= max）ときも使わない
    expect(normalizedUtility(result({ a: 5 }, ["b"]), "a", { min: 1, max: 1 })).toBe(0);
    // その人の利得が無ければ勝者から
    expect(normalizedUtility(result({ b: 5 }, ["a"]), "a", range)).toBe(1);
  });
});

describe("探索 AI は利得の大きさを見る", () => {
  it("MCTS は、どちらを選んでも勝つときに、利得の大きい BIG を選ぶ", async () => {
    const engine = started();
    const legal = engine.getLegalActions("p1");
    const player = new MCTSPlayer("p1", marginRuleset as never, { iterations: 200, seed: 1 });
    const move = await player.computeNextMove(engine.getState(), legal, {});
    expect(move).toMatchObject({ pick: "BIG" });
  });

  it("評価値: 利得があれば BIG（1.0）> SMALL（0.6）。利得が無ければどちらも勝ちで同じ（1.0）", async () => {
    const valueOf = async (ruleset: typeof marginRuleset, pick: "SMALL" | "BIG") => {
      const engine = started(ruleset);
      const player = new MCTSPlayer("p1", ruleset as never, { iterations: 200, seed: 3 });
      const evaluations = await player.analyzeMoves(
        engine.getState(),
        engine.getLegalActions("p1"),
        {},
      );
      return evaluations!.find((e) => (e.action as unknown as { pick: string }).pick === pick)!
        .value;
    };
    expect(await valueOf(marginRuleset, "BIG")).toBeCloseTo(1, 6);
    expect(await valueOf(marginRuleset, "SMALL")).toBeCloseTo(0.6, 6);
    const plain = makeMarginRuleset({ withoutScores: true });
    expect(await valueOf(plain, "BIG")).toBeCloseTo(1, 6);
    expect(await valueOf(plain, "SMALL")).toBeCloseTo(1, 6);
  });

  it("Minimax も、利得の大きい BIG を選ぶ", async () => {
    const engine = started();
    const player = new MinimaxPlayer("p1", marginRuleset as never, { maxDepth: 2 });
    const move = await player.computeNextMove(engine.getState(), engine.getLegalActions("p1"), {});
    expect(move).toMatchObject({ pick: "BIG" });
  });
});

describe("学習の報酬", () => {
  it("利得があれば、0〜1 に直した値を -1〜1 にしたもの（引き分けの水準が 0）", () => {
    expect(rewardFor(result({ a: 5, b: -5 }, ["a"]), "a", range)).toBeCloseTo(1);
    expect(rewardFor(result({ a: 5, b: -5 }, ["a"]), "b", range)).toBeCloseTo(-1);
    // 小さく勝つ（+1）のは、大きく勝つ（+5）より報酬が小さい
    expect(rewardFor(result({ a: 1, b: -1 }, ["a"]), "a", range)).toBeCloseTo(0.2);
    expect(rewardFor(result({ a: 0, b: 0 }, []), "a", range)).toBeCloseTo(0);
  });

  it("利得が無ければ今までどおり（勝 1 / 負 -1 / 引分 0.5）。終局していなければ 0", () => {
    expect(rewardFor({ isFinished: true, winnerIds: ["a"] }, "a")).toBe(1);
    expect(rewardFor({ isFinished: true, winnerIds: ["a"] }, "b")).toBe(-1);
    expect(rewardFor({ isFinished: true, winnerIds: [] }, "a")).toBe(0.5);
    expect(rewardFor({ isFinished: false }, "a", range)).toBe(0);
  });

  it("observe（Step / Reset の報酬）がルールセットの範囲を使う", () => {
    const game = { ruleset: marginRuleset as never, adapter: marginAdapter };
    const engine = started();
    const big = engine.getLegalActions("p1").find((a) => (a as { pick?: string }).pick === "BIG")!;
    engine.dispatch({ ...big, playerId: "p1" }, { builtin: false });
    const t = observe(game, engine.getState(), "p1");
    expect(t.reward).toBeCloseTo(1);
  });
});

describe("解析・総当たり", () => {
  it("解析は、席ごとの平均の利得（payoff）を出す。得点は範囲で 0〜1 に直した値", async () => {
    const r = await analyzeGame(makeMarginGame(), { games: 40, players: 2, seed: "m1" });
    const [first, second] = r.random.outcomes.seats;
    // 席 1 は SMALL（+1）か BIG（+5）を半々で選ぶので、平均はおよそ 3（席 2 はその逆）
    expect(first!.payoff!).toBeGreaterThan(2);
    expect(first!.payoff!).toBeLessThan(4);
    expect(second!.payoff!).toBeCloseTo(-first!.payoff!, 6);
    // 勝率は 100%（席 1 が必ず勝つ）だが、得点は 1 ではなく 0.6〜1 の平均（0.8 付近）
    expect(first!.winRate).toBe(1);
    expect(first!.score).toBeGreaterThan(0.7);
    expect(first!.score).toBeLessThan(0.9);
  });

  it("利得を返さないゲームの解析に payoff は出ない", async () => {
    const r = await analyzeGame(makeMarginGame({ withoutScores: true }), { games: 10, seed: "m2" });
    expect(r.random.outcomes.seats[0]!.payoff).toBeUndefined();
    expect(r.random.outcomes.seats[0]!.score).toBe(1);
  });

  it("総当たり: 勝者が同じでも、利得の大きい手を選ぶ AI の得点が高い", async () => {
    const pick = (which: "SMALL" | "BIG"): AnalysisAgent => ({
      kind: "custom",
      choose: ({ legal }) => legal.find((a) => (a as { pick?: string }).pick === which) ?? null,
    });
    const r = await runTournament(makeMarginGame(), {
      agents: [
        { id: "small", agent: pick("SMALL") },
        { id: "big", agent: pick("BIG") },
      ],
      gamesPerPairing: 10,
      seed: "m3",
    });
    // 席を入れ替えるので、big の得点は (1.0 + 0.4) / 2 = 0.7、small は (0.6 + 0) / 2 = 0.3
    const [pairing] = r.pairings;
    expect(pairing!.a).toBe("small");
    expect(pairing!.aScore).toBeCloseTo(0.3, 6);
    expect(pairing!.bScore).toBeCloseTo(0.7, 6);
    // 勝ち・負けは勝者から数える（席 1 が必ず勝つので、先に座った回数ずつ）
    expect(pairing!.aWins).toBe(5);
    expect(pairing!.bWins).toBe(5);
    expect(pairing!.aPayoff!).toBeCloseTo(-pairing!.bPayoff!, 6);
    expect(r.zeroSum).toBe(true);
    expect(r.standings[0]!.id).toBe("big");
  });

  it("ゼロ和でない利得（両方が得をする）の表では、均衡を出さない", async () => {
    const coop = makeMarginGame({ payoff: () => [3, 3], range: { min: 0, max: 4 } });
    const r = await runTournament(coop, {
      agents: [
        { id: "a", agent: "random" },
        { id: "b", agent: "random" },
      ],
      gamesPerPairing: 4,
      seed: "m4",
    });
    expect(r.zeroSum).toBe(false);
    expect(r.nashExploitability).toBeNull();
    expect(r.standings.every((s) => s.nash === null)).toBe(true);
    // 利得 3 は範囲 [0, 4] で 0.75。どちらも 0.75 を取る
    expect(r.pairings[0]!.aScore).toBeCloseTo(0.75, 6);
    expect(r.pairings[0]!.bScore).toBeCloseTo(0.75, 6);
  });
});

describe("適合性テスト（scores）", () => {
  const scoresCheck = (def: AnyGameDefinition) =>
    runGameConformance(def).checks.find((c) => c.name === "scores");

  it("範囲が合っていれば通る。利得を返さないゲームには項目を出さない", () => {
    expect(scoresCheck(makeMarginGame())?.ok).toBe(true);
    expect(scoresCheck(makeMarginGame({ withoutScores: true, range: null }))).toBeUndefined();
  });

  it("利得を返すのに scoreRange が無い", () => {
    const check = scoresCheck(makeMarginGame({ range: null }));
    expect(check?.ok).toBe(false);
    expect(check?.detail).toContain("no valid scoreRange");
  });

  it("利得が範囲の外・席の一部だけ", () => {
    const outside = scoresCheck(makeMarginGame({ payoff: () => [9, -9] }));
    expect(outside?.ok).toBe(false);
    expect(outside?.detail).toContain("outside scoreRange");
    const base = makeMarginGame();
    const partial = {
      ...base,
      ruleset: {
        ...base.ruleset,
        checkWinCondition: (state: never) => {
          const r = base.ruleset.checkWinCondition(state);
          return r.scores ? { ...r, scores: { [r.winnerIds![0]!]: 1 } } : r;
        },
      },
    } as unknown as AnyGameDefinition;
    const check = scoresCheck(partial);
    expect(check?.ok).toBe(false);
    expect(check?.detail).toContain("no finite number");
  });

  it("範囲だけ書いて壊れている（min >= max）", () => {
    const check = scoresCheck(makeMarginGame({ withoutScores: true, range: { min: 1, max: 1 } }));
    expect(check?.ok).toBe(false);
  });
});
