// packages/shared/analysis/gameAnalysis.test.ts
//
// ゲームの解析の検算。三目並べはランダム同士の結果が知られている
// （先手の勝ち ≈ 58.5%・後手 ≈ 28.8%・引き分け ≈ 12.7%、手数 5〜9、到達しうる局面 5,478）ので、それと比べる。
import { describe, expect, it } from "bun:test";
import type { AnyGameDefinition, CreateOptionField } from "@engine/sdk";
import tictactoe from "@engine/ext-tictactoe";
import highLow from "@engine/ext-high-low";
import {
  AnalysisAbortedError,
  analyzeGame,
  analyzeSweep,
  suggestSweepValues,
  type GameAnalysisReport,
} from "@engine/shared/analysis/gameAnalysis";
import { chiSquarePValue, summarize, wilsonInterval } from "@engine/shared/analysis/stats";
import { variableSeatsGame } from "@engine/shared/testing/variableSeatsGame";

const ttt = tictactoe[0]! as AnyGameDefinition;
const hl = highLow.find((e) => e.type === "high_low_match")! as AnyGameDefinition;

/** 時間で変わる項目を除く（再現性の比較用） */
const stable = (r: GameAnalysisReport) => ({
  ...r,
  elapsedMs: 0,
  random: { ...r.random, msPerMove: 0 },
});

describe("stats", () => {
  it("カイ二乗の p 値・Wilson の区間・分布の要約", () => {
    expect(chiSquarePValue(3.841, 1)).toBeCloseTo(0.05, 3);
    expect(chiSquarePValue(5.991, 2)).toBeCloseTo(0.05, 3);
    expect(chiSquarePValue(0, 3)).toBe(1);
    const [lo, hi] = wilsonInterval(50, 100);
    expect(lo).toBeCloseTo(0.404, 2);
    expect(hi).toBeCloseTo(0.596, 2);
    expect(wilsonInterval(0, 10)[0]).toBe(0);
    const d = summarize([1, 2, 3, 4, 5]);
    expect(d).toMatchObject({ n: 5, mean: 3, min: 1, median: 3, max: 5 });
    expect(d.histogram.map((b) => b.count)).toEqual([1, 1, 1, 1, 1]);
  });
});

describe("analyzeGame", () => {
  it("人数が既定の席数より多くても着席できる（席の数は playersConfig の長さで伝える）", async () => {
    // 既定は 2 席のゲーム。3・4 人でも全局が終局する
    for (const players of [2, 3, 4]) {
      const r = await analyzeGame(variableSeatsGame, { games: 6, players, seed: "seats" });
      expect(r.random.outcomes.seats).toHaveLength(players);
      expect(r.random.outcomes.unfinished).toBe(0);
    }
  });

  it("三目並べのランダム同士の結果が知られた値に近い", async () => {
    const r = await analyzeGame(ttt, { games: 600, seed: "ttt" });
    const [first, second] = r.random.outcomes.seats;
    expect(first!.winRate).toBeGreaterThan(0.53);
    expect(first!.winRate).toBeLessThan(0.64);
    expect(second!.winRate).toBeGreaterThan(0.23);
    expect(second!.winRate).toBeLessThan(0.34);
    expect(r.random.outcomes.drawRate).toBeGreaterThan(0.08);
    expect(r.random.outcomes.drawRate).toBeLessThan(0.18);
    expect(r.random.outcomes.unfinished).toBe(0);
    // 先手が大きく勝ち越す
    expect(r.random.outcomes.seatBalance!.p).toBeLessThan(0.001);
    expect(r.notes.map((n) => n.code)).toContain("SEAT_IMBALANCE_RANDOM");
    expect(r.random.length.min).toBeGreaterThanOrEqual(5);
    expect(r.random.length.max).toBeLessThanOrEqual(9);
    expect(r.random.branching.max).toBe(9);
    expect(r.random.branching.min).toBeGreaterThanOrEqual(1);
    expect(r.random.positions.distinct).toBeGreaterThan(100);
    expect(r.random.positions.distinct).toBeLessThanOrEqual(5478);
    expect(r.random.gameTreeLog10.mean).toBeGreaterThan(3);
    expect(r.games).toHaveLength(600);
  });

  it("同じ設定なら同じ報告になる（MCTS の段も）", async () => {
    const config = { games: 30, skillGames: 2, mirrorGames: 1, mctsIterations: 50, seed: "same" };
    const a = await analyzeGame(ttt, config);
    const b = await analyzeGame(ttt, config);
    expect(stable(a)).toEqual(stable(b));
    const c = await analyzeGame(ttt, { ...config, seed: "other" });
    expect(stable(c).games).not.toEqual(stable(a).games);
  });

  it("MCTS はランダムより勝つ（上手さが結果に効く）", async () => {
    const r = await analyzeGame(ttt, {
      games: 200,
      skillGames: 12,
      mctsIterations: 300,
      seed: "skill",
    });
    expect(r.skill!.gain).toBeGreaterThan(0.1);
    expect(r.skill!.score).toBeGreaterThan(r.skill!.baseline);
    expect(r.searchKinds).toEqual(["mcts"]);
    expect(r.choiceImpact!.decisions).toBeGreaterThan(0);
    // MCTS の席はどちらの席にも座る
    expect(new Set(r.games.filter((g) => g.phase === "skill").map((g) => g.searchSeat))).toEqual(
      new Set([0, 1]),
    );
  });

  it("ゲーム固有の指標（GameDefinition.analysis.metrics）を終局した対局ごとに測る", async () => {
    const def: AnyGameDefinition = {
      ...ttt,
      analysis: {
        metrics: {
          filled: (s) => (s as unknown as { board: unknown[] }).board.filter((c) => c).length,
          broken: () => {
            throw new Error("boom");
          },
        },
      },
    };
    const r = await analyzeGame(def, { games: 40, seed: "metrics" });
    expect(r.random.metrics.filled!.n).toBe(40);
    expect(r.random.metrics.filled!.min).toBeGreaterThanOrEqual(5);
    expect(r.notes).toContainEqual(expect.objectContaining({ code: "METRIC_ERROR" }));
  });

  it("隠し情報のあるゲームも解析でき、options を振ると手数が変わる", async () => {
    const sweep = await analyzeSweep(
      hl,
      { games: 40, seed: "sweep" },
      { key: "targetWins", values: [1, 3] },
    );
    expect(sweep.entries.map((e) => e.report.config.options.targetWins)).toEqual([1, 3]);
    const [short, long] = sweep.entries.map((e) => e.report.random.length.mean);
    expect(long!).toBeGreaterThan(short!);
    expect(sweep.entries[0]!.report.random.hiddenInformationRate).toBeGreaterThan(0);
  });

  it("検証を通らない options は捨てて知らせる", async () => {
    const r = await analyzeGame(hl, { games: 5, options: { targetWins: 99, bogus: 1 } });
    expect(r.config.options).toEqual({});
    expect(r.notes).toContainEqual(expect.objectContaining({ code: "OPTION_DROPPED" }));
  });

  it("中断できる", async () => {
    const controller = new AbortController();
    const running = analyzeGame(
      ttt,
      { games: 100_000 },
      {
        signal: controller.signal,
        onProgress: (p) => p.done === 10 && controller.abort(),
      },
    );
    await expect(running).rejects.toBeInstanceOf(AnalysisAbortedError);
  });
});

describe("suggestSweepValues", () => {
  it("入力欄の部品から振る値を作る", () => {
    const integer: CreateOptionField = { kind: "integer", min: 1, max: 5 };
    expect(suggestSweepValues(integer)).toEqual([1, 2, 3, 4, 5]);
    expect(suggestSweepValues({ kind: "integer", min: 0, max: 100 })).toEqual([0, 25, 50, 75, 100]);
    expect(suggestSweepValues({ kind: "number", min: 0, max: 10, step: 0.5 }, 3)).toEqual([
      0, 5, 10,
    ]);
    expect(suggestSweepValues({ kind: "boolean" })).toEqual([false, true]);
    expect(suggestSweepValues({ kind: "choice", choices: ["a", "b"] })).toEqual(["a", "b"]);
  });
});
