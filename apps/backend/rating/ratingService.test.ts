// apps/backend/rating/ratingService.test.ts
import { beforeEach, describe, expect, it } from "bun:test";
import { userRepo } from "@engine/backend/auth/userStore";
import { InMemoryUserRepository } from "@engine/backend/auth/InMemoryUserRepository";
import { processSessionRatings } from "./ratingService";
import { ratingStrategyRegistry } from "./strategies/registry";
import { GlickoRatingStrategy } from "./strategies/GlickoRatingStrategy";
import type { BaseGameState, GameResult } from "@engine/sdk";

describe("ratingService", () => {
  const inMemory = userRepo as InMemoryUserRepository;

  beforeEach(async () => {
    inMemory.clear();
    await userRepo.createUser({ username: "alice", passwordHash: "pass1" });
    await userRepo.createUser({ username: "bob", passwordHash: "pass2" });
  });

  it("登録ユーザー同士の対戦で勝者のレートが上がり、敗者のレートが下がること", () => {
    return (async () => {
      const state: BaseGameState = {
        status: "FINISHED",
        players: { "1": "alice", "-1": "bob" },
      };
      const result: GameResult = {
        isFinished: true,
        winnerIds: ["alice"],
      };

      const changes = await processSessionRatings("reversi", state, result);
      expect(changes.length).toBe(2);

      const aliceChange = changes.find((c) => c.playerId === "alice")!;
      const bobChange = changes.find((c) => c.playerId === "bob")!;
      expect(aliceChange.newRating).toBe(1516);
      expect(bobChange.newRating).toBe(1484);

      // DB の値を確認
      const aliceRatings = await userRepo.getRatings("alice");
      expect(aliceRatings["reversi"]).toEqual({
        rating: 1516,
        gamesPlayed: 1,
        wins: 1,
        losses: 0,
        draws: 0,
        lastUpdated: expect.any(String),
      });

      const bobRatings = await userRepo.getRatings("bob");
      expect(bobRatings["reversi"]).toEqual({
        rating: 1484,
        gamesPlayed: 1,
        wins: 0,
        losses: 1,
        draws: 0,
        lastUpdated: expect.any(String),
      });
    })();
  });

  it("引き分けの場合、両者の draws が増えレートは変動しないこと", () => {
    return (async () => {
      const state: BaseGameState = {
        status: "FINISHED",
        players: { "1": "alice", "-1": "bob" },
      };
      const result: GameResult = {
        isFinished: true,
        winnerIds: [], // 引き分け
      };

      const changes = await processSessionRatings("reversi", state, result);
      expect(changes.length).toBe(2);
      expect(changes[0]!.delta).toBe(0);
      expect(changes[1]!.delta).toBe(0);

      const aliceRatings = await userRepo.getRatings("alice");
      expect(aliceRatings["reversi"]!.draws).toBe(1);
      expect(aliceRatings["reversi"]!.rating).toBe(1500);
    })();
  });

  it("Anonymous ユーザーが参加している場合はレート変動がスキップされること", () => {
    return (async () => {
      const state: BaseGameState = {
        status: "FINISHED",
        players: { "1": "alice", "-1": "anonymous" },
      };
      const result: GameResult = {
        isFinished: true,
        winnerIds: ["alice"],
      };

      const changes = await processSessionRatings("reversi", state, result);
      expect(changes).toEqual([]);

      const aliceRatings = await userRepo.getRatings("alice");
      expect(aliceRatings["reversi"]).toBeUndefined();
    })();
  });

  it("ゲスト（guest_）ユーザーが参加している場合はレート変動がスキップされること", () => {
    return (async () => {
      const state: BaseGameState = {
        status: "FINISHED",
        players: { "1": "alice", "-1": "guest_a1b2c3d4e5f6" },
      };
      const result: GameResult = {
        isFinished: true,
        winnerIds: ["alice"],
      };

      const changes = await processSessionRatings("reversi", state, result);
      expect(changes).toEqual([]);

      const aliceRatings = await userRepo.getRatings("alice");
      expect(aliceRatings["reversi"]).toBeUndefined();
    })();
  });

  it("DB に存在しないユーザーが参加している場合もスキップされること", () => {
    return (async () => {
      const state: BaseGameState = {
        status: "FINISHED",
        players: { "1": "alice", "-1": "stranger_unknown" },
      };
      const result: GameResult = {
        isFinished: true,
        winnerIds: ["alice"],
      };

      const changes = await processSessionRatings("reversi", state, result);
      expect(changes).toEqual([]);
    })();
  });

  it("ソロプレイ（1人）の場合はスキップされること", () => {
    return (async () => {
      const state: BaseGameState = {
        status: "FINISHED",
        players: { "1": "alice" },
      };
      const result: GameResult = {
        isFinished: true,
        winnerIds: ["alice"],
      };

      const changes = await processSessionRatings("sudoku", state, result);
      expect(changes).toEqual([]);
    })();
  });

  it("未終了（isFinished: false）の場合はスキップされること", () => {
    return (async () => {
      const state: BaseGameState = {
        status: "PLAYING",
        players: { "1": "alice", "-1": "bob" },
      };
      const result: GameResult = {
        isFinished: false,
      };

      const changes = await processSessionRatings("reversi", state, result);
      expect(changes).toEqual([]);
    })();
  });

  it("GlickoStrategy が登録されたゲームではレートと RD が更新されること", async () => {
    ratingStrategyRegistry.register("chess", new GlickoRatingStrategy());

    const state: BaseGameState = {
      status: "FINISHED",
      players: { "1": "alice", "-1": "bob" },
    };
    const result: GameResult = {
      isFinished: true,
      winnerIds: ["alice"],
    };

    const changes = await processSessionRatings("chess", state, result);
    expect(changes.length).toBe(2);

    const aliceChange = changes.find((c) => c.playerId === "alice")!;
    expect(aliceChange.newRating).toBeGreaterThan(1500);
    expect(aliceChange.newRatingDeviation!).toBeLessThan(350);

    const aliceRatings = await userRepo.getRatings("alice");
    expect(aliceRatings["chess"]!.rating).toBe(aliceChange.newRating);
    expect(aliceRatings["chess"]!.ratingDeviation).toBe(aliceChange.newRatingDeviation);
  });
});
