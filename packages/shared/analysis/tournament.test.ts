// 総当たりの検算。三目並べは、ランダム同士なら先手が勝ち越し、探索はランダムに勝つことが知られている。
import { describe, expect, it } from "bun:test";
import type { AnyGameDefinition } from "@engine/sdk";
import tictactoe from "@engine/ext-tictactoe";
import {
  AnalysisAbortedError,
  runTournament,
  type TournamentReport,
} from "@engine/shared/analysis/tournament";
import { variableSeatsGame } from "@engine/shared/testing/variableSeatsGame";

const ttt = tictactoe[0]! as AnyGameDefinition;

/** 時間で変わる項目を除く（再現性の比較用） */
const stable = (r: TournamentReport) => ({ ...r, elapsedMs: 0 });

const agents = [
  { id: "random", agent: "random" as const },
  { id: "mcts-20", agent: { kind: "mcts" as const, iterations: 20 } },
  { id: "mcts-300", agent: { kind: "mcts" as const, iterations: 300 } },
];

describe("runTournament（2 人）", () => {
  it("探索はランダムに勝ち、より深く読む探索がより強い", async () => {
    const r = await runTournament(ttt, { agents, gamesPerPairing: 30, seed: "t1" });
    const rank = (id: string) => r.standings.findIndex((s) => s.id === id);
    expect(rank("mcts-300")).toBeLessThan(rank("random"));
    expect(rank("mcts-20")).toBeLessThan(rank("random"));
    const score = (a: string, b: string) =>
      r.scoreMatrix![agents.findIndex((x) => x.id === a)]![agents.findIndex((x) => x.id === b)]!;
    expect(score("mcts-300", "random")).toBeGreaterThan(0.8);
    expect(r.standings[0]!.elo!).toBeGreaterThan(r.standings.at(-1)!.elo!);
    expect(r.unfinished).toBe(0);
  }, 30_000);

  it("表は対称（i が j に取る得点と、j が i に取る得点の和が 1）で、対角は 0.5", async () => {
    const r = await runTournament(ttt, { agents, gamesPerPairing: 10, seed: "t2" });
    const m = r.scoreMatrix!;
    for (let i = 0; i < m.length; i++) {
      expect(m[i]![i]).toBe(0.5);
      for (let j = 0; j < m.length; j++) expect(m[i]![j]! + m[j]![i]!).toBeCloseTo(1, 9);
    }
    expect(r.pairings).toHaveLength(3);
    for (const p of r.pairings) {
      expect(p.aWins + p.bWins + p.draws).toBe(p.games);
      expect(p.games).toBe(10);
    }
    // 均衡の混合は確率の分布で、よく当てはまる
    const sum = r.standings.reduce((s, x) => s + x.nash!, 0);
    expect(sum).toBeCloseTo(1, 6);
    expect(r.nashExploitability!).toBeLessThan(0.05);
  });

  it("ランダム同士の先手の得点は 0.5 より大きい（三目並べは先手有利）", async () => {
    const r = await runTournament(ttt, {
      agents: [
        { id: "r1", agent: "random" },
        { id: "r2", agent: "random" },
      ],
      gamesPerPairing: 200,
      seed: "t3",
    });
    expect(r.firstSeatScore!).toBeGreaterThan(0.53);
    // 同じ強さなので、表は 0.5 に近い
    expect(Math.abs(r.scoreMatrix![0]![1]! - 0.5)).toBeLessThan(0.1);
  });

  it("同じ設定なら同じ報告になる", async () => {
    const config = { agents, gamesPerPairing: 6, seed: "t4" };
    const a = await runTournament(ttt, config);
    const b = await runTournament(ttt, config);
    expect(stable(a)).toEqual(stable(b));
  });

  it("自分で書いた関数の AI も参加できる（合法手の最初を指す AI は、探索に負ける）", async () => {
    const r = await runTournament(ttt, {
      agents: [
        { id: "first-legal", agent: { kind: "custom", choose: ({ legal }) => legal[0] ?? null } },
        { id: "mcts", agent: { kind: "mcts", iterations: 200 } },
      ],
      gamesPerPairing: 20,
      seed: "t5",
    });
    expect(r.standings[0]!.id).toBe("mcts");
    expect(r.scoreMatrix![1]![0]!).toBeGreaterThan(0.8);
  });

  it("Minimax も使える（深く読めば、ランダムに負けない）", async () => {
    const r = await runTournament(ttt, {
      agents: [
        { id: "random", agent: "random" },
        { id: "minimax-9", agent: { kind: "minimax", depth: 9 } },
      ],
      gamesPerPairing: 10,
      seed: "t6",
    });
    // 完全に読めるので、ランダムには一度も負けない
    // a はランダム、b は Minimax
    expect(r.pairings[0]!.aWins).toBe(0);
    expect(r.pairings[0]!.bWins).toBeGreaterThan(0);
    expect(r.scoreMatrix![1]![0]!).toBeGreaterThanOrEqual(0.85);
  }, 30_000);

  it("進み具合を伝え、中断できる", async () => {
    const seen: number[] = [];
    await runTournament(
      ttt,
      { agents, gamesPerPairing: 2, seed: "t7" },
      { onProgress: (p) => seen.push(p.done) },
    );
    expect(seen.at(-1)).toBe(6);
    const controller = new AbortController();
    controller.abort();
    await expect(
      runTournament(ttt, { agents, gamesPerPairing: 2 }, { signal: controller.signal }),
    ).rejects.toBeInstanceOf(AnalysisAbortedError);
  });

  it("AI が 2 つ未満・名前の重複は拒否する", async () => {
    await expect(runTournament(ttt, { agents: [agents[0]!] })).rejects.toThrow(/at least 2/);
    await expect(
      runTournament(ttt, { agents: [agents[0]!, { id: "random", agent: "random" }] }),
    ).rejects.toThrow(/unique/);
  });
});

describe("runTournament（3 人以上）", () => {
  it("席ごとに AI を無作為に選ぶ対局の平均得点を出す（表・Elo・均衡は出さない）", async () => {
    const r = await runTournament(variableSeatsGame, {
      agents: [
        { id: "a", agent: "random" },
        { id: "b", agent: "random" },
        { id: "c", agent: "random" },
      ],
      players: 3,
      gamesPerPairing: 40,
      seed: "t8",
    });
    expect(r.config.players).toBe(3);
    expect(r.scoreMatrix).toBeNull();
    expect(r.standings).toHaveLength(3);
    expect(r.standings.every((s) => s.elo === null && s.nash === null)).toBe(true);
    expect(r.unfinished).toBe(0);
    // 全員ランダムなら、AI の平均得点は 3 人戦の平均（1/3）に近い
    for (const s of r.standings) expect(Math.abs(s.meanScore - 1 / 3)).toBeLessThan(0.15);
  });
});
