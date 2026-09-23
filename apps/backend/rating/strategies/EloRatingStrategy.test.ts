// apps/backend/rating/strategies/EloRatingStrategy.test.ts
import { describe, expect, it } from "bun:test";
import { EloRatingStrategy } from "./EloRatingStrategy";
import type { PlayerRatingInput } from "@engine/backend/rating/types";

describe("EloRatingStrategy", () => {
  const strategy = new EloRatingStrategy({ kFactor: 32, minRating: 100 });

  it("期待勝率の計算が対称的であること", () => {
    const eA = strategy.calculateExpectedScore(1500, 1500);
    const eB = strategy.calculateExpectedScore(1500, 1500);
    expect(eA).toBeCloseTo(0.5, 5);
    expect(eB).toBeCloseTo(0.5, 5);

    const eHigh = strategy.calculateExpectedScore(1600, 1400);
    const eLow = strategy.calculateExpectedScore(1400, 1600);
    expect(eHigh + eLow).toBeCloseTo(1, 5);
    expect(eHigh).toBeGreaterThan(0.7);
  });

  it("1v1: 同レート対決で勝者が+16、敗者が-16になること", () => {
    const players: PlayerRatingInput[] = [
      { playerId: "alice", currentRating: 1500, outcome: "win" },
      { playerId: "bob", currentRating: 1500, outcome: "loss" },
    ];

    const changes = strategy.calculateChanges(players);
    expect(changes).toEqual([
      { playerId: "alice", oldRating: 1500, newRating: 1516, delta: 16, outcome: "win" },
      { playerId: "bob", oldRating: 1500, newRating: 1484, delta: -16, outcome: "loss" },
    ]);
  });

  it("1v1: 同レート対決で引き分けの場合は変動が0であること", () => {
    const players: PlayerRatingInput[] = [
      { playerId: "alice", currentRating: 1500, outcome: "draw" },
      { playerId: "bob", currentRating: 1500, outcome: "draw" },
    ];

    const changes = strategy.calculateChanges(players);
    expect(changes).toEqual([
      { playerId: "alice", oldRating: 1500, newRating: 1500, delta: 0, outcome: "draw" },
      { playerId: "bob", oldRating: 1500, newRating: 1500, delta: 0, outcome: "draw" },
    ]);
  });

  it("1v1: 格下が格上に勝った場合、大きくレートが上昇すること", () => {
    const players: PlayerRatingInput[] = [
      { playerId: "underdog", currentRating: 1300, outcome: "win" },
      { playerId: "champion", currentRating: 1700, outcome: "loss" },
    ];

    const changes = strategy.calculateChanges(players);
    const underdog = changes.find((c) => c.playerId === "underdog")!;
    const champion = changes.find((c) => c.playerId === "champion")!;

    expect(underdog.delta).toBeGreaterThan(25);
    expect(champion.delta).toBeLessThan(-25);
    expect(underdog.delta + champion.delta).toBe(0);
  });

  it("下限レート（100）を下回らないこと", () => {
    const players: PlayerRatingInput[] = [
      { playerId: "normal", currentRating: 120, outcome: "win" },
      { playerId: "weak", currentRating: 105, outcome: "loss" },
    ];

    const changes = strategy.calculateChanges(players);
    const weak = changes.find((c) => c.playerId === "weak")!;
    expect(weak.newRating).toBe(100);
    expect(weak.delta).toBe(-5);
  });

  it("多人数（4人対戦）でも正常にペアワイズ計算されること", () => {
    const players: PlayerRatingInput[] = [
      { playerId: "p1", currentRating: 1500, outcome: "win" },
      { playerId: "p2", currentRating: 1500, outcome: "loss" },
      { playerId: "p3", currentRating: 1500, outcome: "loss" },
      { playerId: "p4", currentRating: 1500, outcome: "loss" },
    ];

    const changes = strategy.calculateChanges(players);
    const winner = changes.find((c) => c.playerId === "p1")!;
    const loser = changes.find((c) => c.playerId === "p2")!;

    expect(winner.delta).toBe(16);
    expect(loser.delta).toBe(-5); // round(-16 / 3) = -5
  });

  it("1人の場合は変動しないこと", () => {
    const players: PlayerRatingInput[] = [
      { playerId: "solo", currentRating: 1500, outcome: "win" },
    ];
    const changes = strategy.calculateChanges(players);
    expect(changes[0]!.delta).toBe(0);
  });
});
