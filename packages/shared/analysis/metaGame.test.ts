import { describe, expect, it } from "bun:test";
import { bradleyTerryElo, nashMixture } from "@engine/shared/analysis/metaGame";

/** i が j と戦った平均得点の表と、対局数の表を、勝率 p[i][j] から作る */
const tables = (p: number[][], games = 100) => ({
  scores: p.map((row, i) => row.map((v, j) => (i === j ? 0.5 : v))),
  games: p.map((row, i) => row.map((_, j) => (i === j ? 0 : games))),
});

describe("bradleyTerryElo", () => {
  it("強い順に高い値になり、全員の平均は 1500", () => {
    // 0 が 1 に 75%、1 が 2 に 75%、0 が 2 に 90%
    const { scores, games } = tables([
      [0.5, 0.75, 0.9],
      [0.25, 0.5, 0.75],
      [0.1, 0.25, 0.5],
    ]);
    const elo = bradleyTerryElo(scores, games);
    expect(elo[0]!).toBeGreaterThan(elo[1]!);
    expect(elo[1]!).toBeGreaterThan(elo[2]!);
    expect(elo.reduce((s, v) => s + v, 0) / 3).toBeCloseTo(1500, 0);
  });

  it("勝率 75% は Elo で約 191 点差（400·log10(3)）", () => {
    const { scores, games } = tables([
      [0.5, 0.75],
      [0.25, 0.5],
    ]);
    const [a, b] = bradleyTerryElo(scores, games) as [number, number];
    // 仮想の相手の事前があるので、ぴったりよりやや小さい
    expect(a - b).toBeGreaterThan(150);
    expect(a - b).toBeLessThan(191.5);
  });

  it("互角なら同じ値。1 勝もしない AI も有限の値になる", () => {
    const even = tables([
      [0.5, 0.5],
      [0.5, 0.5],
    ]);
    const [a, b] = bradleyTerryElo(even.scores, even.games) as [number, number];
    expect(a).toBeCloseTo(b, 6);
    const sweep = tables([
      [0.5, 1],
      [0, 0.5],
    ]);
    const elo = bradleyTerryElo(sweep.scores, sweep.games);
    expect(elo.every(Number.isFinite)).toBe(true);
    expect(elo[0]!).toBeGreaterThan(elo[1]!);
  });

  it("空・1 つでも壊れない", () => {
    expect(bradleyTerryElo([], [])).toEqual([]);
    expect(bradleyTerryElo([[0.5]], [[0]])).toEqual([1500]);
  });
});

describe("nashMixture", () => {
  it("じゃんけん（循環）の均衡は 3 つとも 1/3", () => {
    // 0 > 1 > 2 > 0
    const { mixture, exploitability } = nashMixture([
      [0.5, 1, 0],
      [0, 0.5, 1],
      [1, 0, 0.5],
    ]);
    for (const p of mixture) expect(p).toBeCloseTo(1 / 3, 1);
    expect(exploitability).toBeLessThan(0.02);
  });

  it("他の全員に勝つ AI がいれば、その AI がほぼ全部（純粋な均衡）", () => {
    const { mixture, exploitability } = nashMixture([
      [0.5, 0.9, 0.8],
      [0.1, 0.5, 0.6],
      [0.2, 0.4, 0.5],
    ]);
    expect(mixture[0]!).toBeGreaterThan(0.95);
    expect(exploitability).toBeLessThan(0.02);
  });

  it("支配された AI は均衡で確率がほぼ 0（一部の相手にだけ強い AI は残る）", () => {
    // 0 は 1 に勝ち、1 は 2 に勝ち、2 は 0 に負ける（0 > 1 > 2 かつ 0 > 2）→ 0 だけが残る
    const { mixture } = nashMixture([
      [0.5, 0.8, 0.8],
      [0.2, 0.5, 0.8],
      [0.2, 0.2, 0.5],
    ]);
    expect(mixture[1]!).toBeLessThan(0.05);
    expect(mixture[2]!).toBeLessThan(0.05);
  });

  it("空・1 つでも壊れない", () => {
    expect(nashMixture([])).toEqual({ mixture: [], exploitability: 0 });
    expect(nashMixture([[0.5]])).toEqual({ mixture: [1], exploitability: 0 });
  });
});
