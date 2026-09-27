// apps/backend/rating/sessionStoreRating.test.ts
import { beforeEach, describe, expect, it } from "bun:test";
import { userRepo } from "@engine/backend/auth/userStore";
import { InMemoryUserRepository } from "@engine/backend/auth/InMemoryUserRepository";
import { createSession, sessions, repo } from "@engine/backend/store/sessionStore";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";

import { setIoInstance } from "@engine/backend/network/io";
import type { Server } from "socket.io";

const mockIo = {
  in: () => ({ fetchSockets: async () => [] }),
  local: { in: () => ({ fetchSockets: async () => [] }) },
  to: () => ({ emit: () => {} }),
} as unknown as Server;

describe("SessionStore Rating Integration", () => {
  const inMemory = userRepo as InMemoryUserRepository;

  beforeEach(async () => {
    setIoInstance(mockIo);
    inMemory.clear();
    sessions.clear();
    for (const { gameId } of await repo.listSessions()) await repo.deleteSession(gameId);

    await userRepo.createUser({ username: "alice", passwordHash: "pass1" });
    await userRepo.createUser({ username: "bob", passwordHash: "pass2" });
  });

  it("対局が終局した際に commit で自動的にユーザーレーティングが更新されること", async () => {
    const engine = new UniversalEngine(TicTacToeRuleset, {});
    // 着席
    engine.dispatch({ type: "JOIN", playerId: "alice" });
    engine.dispatch({ type: "JOIN", playerId: "bob" });
    engine.dispatch({ type: "START" });

    const { server } = createSession("tictactoe-match-1", engine, "tictactoe");
    await server.commit();

    // alice (O) vs bob (X)
    // 0 1 2
    // 3 4 5
    // 6 7 8
    // alice: 0, 1, 2 (O 勝利)
    // bob: 3, 4
    await server.dispatchAction("alice", { type: "PLACE", index: 0 });
    await server.dispatchAction("bob", { type: "PLACE", index: 3 });
    await server.dispatchAction("alice", { type: "PLACE", index: 1 });
    await server.dispatchAction("bob", { type: "PLACE", index: 4 });
    // alice の勝利着手 (PLACE index 2)
    const winSuccess = await server.dispatchAction("alice", { type: "PLACE", index: 2 });
    expect(winSuccess).toBe(true);
    expect(server.engine.getState().status).toBe("FINISHED");
    expect(server.isRatingProcessed).toBe(true);

    // alice のレートが 1516、bob のレートが 1484 に更新されていること
    const aliceRatings = await userRepo.getRatings("alice");
    const bobRatings = await userRepo.getRatings("bob");

    expect(aliceRatings["tictactoe"]).toEqual({
      rating: 1516,
      gamesPlayed: 1,
      wins: 1,
      losses: 0,
      draws: 0,
      lastUpdated: expect.any(String),
    });

    expect(bobRatings["tictactoe"]).toEqual({
      rating: 1484,
      gamesPlayed: 1,
      wins: 0,
      losses: 1,
      draws: 0,
      lastUpdated: expect.any(String),
    });

    // 再度 commit しても二重更新されないこと
    await server.commit();
    const aliceRatingsAfter = await userRepo.getRatings("alice");
    expect(aliceRatingsAfter["tictactoe"]!.gamesPlayed).toBe(1);
    expect(aliceRatingsAfter["tictactoe"]!.rating).toBe(1516);
  });
});
