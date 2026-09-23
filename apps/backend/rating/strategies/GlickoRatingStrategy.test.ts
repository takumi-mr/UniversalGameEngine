// apps/backend/rating/strategies/GlickoRatingStrategy.test.ts
import { describe, expect, it } from "bun:test";
import { GlickoRatingStrategy } from "./GlickoRatingStrategy";
import type { PlayerRatingInput } from "@engine/backend/rating/types";

describe("GlickoRatingStrategy", () => {
  const strategy = new GlickoRatingStrategy();

  it("同レート・同RDの場合、期待勝率は0.5であること", () => {
    const e = strategy.expectedScore(1500, 1500, 350);
    expect(e).toBeCloseTo(0.5, 5);
  });

  it("相手のRDが大きいほど、期待勝率の傾きが穏やかになること", () => {
    // 相手が 1300 で確信度が高い（RD=50）とき
    const eCertain = strategy.expectedScore(1500, 1300, 50);
    // 相手が 1300 だが確信度が低い（RD=350）とき
    const eUncertain = strategy.expectedScore(1500, 1300, 350);

    expect(eCertain).toBeGreaterThan(eUncertain);
    expect(eUncertain).toBeGreaterThan(0.5);
  });

  it("1v1: 対局後に勝者のレートが上がり、両者のRDが減少すること", () => {
    const players: PlayerRatingInput[] = [
      { playerId: "alice", currentRating: 1500, ratingDeviation: 350, outcome: "win" },
      { playerId: "bob", currentRating: 1500, ratingDeviation: 350, outcome: "loss" },
    ];

    const changes = strategy.calculateChanges(players);
    expect(changes.length).toBe(2);

    const alice = changes.find((c) => c.playerId === "alice")!;
    const bob = changes.find((c) => c.playerId === "bob")!;

    expect(alice.newRating).toBeGreaterThan(1500);
    expect(bob.newRating).toBeLessThan(1500);

    // 両者の RD が 350 から減少していること（確信度アップ）
    expect(alice.newRatingDeviation!).toBeLessThan(350);
    expect(bob.newRatingDeviation!).toBeLessThan(350);
  });

  it("RDが小さい（実績の多い）プレイヤーはレート変動が小さくなること", () => {
    // 新規プレイヤー (RD=350)
    const noviceMatch: PlayerRatingInput[] = [
      { playerId: "novice", currentRating: 1500, ratingDeviation: 350, outcome: "win" },
      { playerId: "opponent1", currentRating: 1500, ratingDeviation: 200, outcome: "loss" },
    ];
    // ベテランプレイヤー (RD=60)
    const veteranMatch: PlayerRatingInput[] = [
      { playerId: "veteran", currentRating: 1500, ratingDeviation: 60, outcome: "win" },
      { playerId: "opponent2", currentRating: 1500, ratingDeviation: 200, outcome: "loss" },
    ];

    const noviceChanges = strategy.calculateChanges(noviceMatch);
    const veteranChanges = strategy.calculateChanges(veteranMatch);

    const noviceDelta = noviceChanges.find((c) => c.playerId === "novice")!.delta;
    const veteranDelta = veteranChanges.find((c) => c.playerId === "veteran")!.delta;

    expect(noviceDelta).toBeGreaterThan(veteranDelta);
  });

  it("同レート同RDの引き分けでレートは維持され、RDが減少すること", () => {
    const players: PlayerRatingInput[] = [
      { playerId: "p1", currentRating: 1500, ratingDeviation: 200, outcome: "draw" },
      { playerId: "p2", currentRating: 1500, ratingDeviation: 200, outcome: "draw" },
    ];

    const changes = strategy.calculateChanges(players);
    const p1 = changes.find((c) => c.playerId === "p1")!;
    const p2 = changes.find((c) => c.playerId === "p2")!;

    expect(p1.delta).toBe(0);
    expect(p2.delta).toBe(0);
    expect(p1.newRatingDeviation!).toBeLessThan(200);
    expect(p2.newRatingDeviation!).toBeLessThan(200);
  });

  it("下限RD（30）および下限レート（100）を下回らないこと", () => {
    const strategyWithLimits = new GlickoRatingStrategy({ minRD: 30, minRating: 100 });
    const players: PlayerRatingInput[] = [
      { playerId: "winner", currentRating: 1500, ratingDeviation: 32, outcome: "win" },
      { playerId: "loser", currentRating: 105, ratingDeviation: 32, outcome: "loss" },
    ];

    const changes = strategyWithLimits.calculateChanges(players);
    const winner = changes.find((c) => c.playerId === "winner")!;
    const loser = changes.find((c) => c.playerId === "loser")!;

    expect(winner.newRatingDeviation).toBeGreaterThanOrEqual(30);
    expect(loser.newRating).toBeGreaterThanOrEqual(100);
  });

  it("多人数（4人対戦）でも正常に計算されRDが減少すること", () => {
    const players: PlayerRatingInput[] = [
      { playerId: "p1", currentRating: 1500, ratingDeviation: 350, outcome: "win" },
      { playerId: "p2", currentRating: 1500, ratingDeviation: 350, outcome: "loss" },
      { playerId: "p3", currentRating: 1500, ratingDeviation: 350, outcome: "loss" },
      { playerId: "p4", currentRating: 1500, ratingDeviation: 350, outcome: "loss" },
    ];

    const changes = strategy.calculateChanges(players);
    expect(changes.length).toBe(4);

    const winner = changes.find((c) => c.playerId === "p1")!;
    const loser = changes.find((c) => c.playerId === "p2")!;

    expect(winner.delta).toBeGreaterThan(0);
    expect(loser.delta).toBeLessThan(0);
    expect(winner.newRatingDeviation!).toBeLessThan(350);
    expect(loser.newRatingDeviation!).toBeLessThan(350);
  });

  it("参加者1人の場合は変動しないこと", () => {
    const players: PlayerRatingInput[] = [
      { playerId: "solo", currentRating: 1500, ratingDeviation: 350, outcome: "win" },
    ];
    const changes = strategy.calculateChanges(players);
    expect(changes[0]!.delta).toBe(0);
    expect(changes[0]!.newRatingDeviation).toBe(350);
  });
});
