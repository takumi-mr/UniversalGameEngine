// packages/shared/__tests__/conformance/determinism.test.ts

import { describe, it, expect, spyOn } from "bun:test";
import { gameRegistry } from "@engine/extension-host";
import { UniversalEngine, type InternalGameState } from "@engine/shared/UniversalEngine";
import { assertDeterministic } from "@engine/shared/testing/assertDeterministic";
import { ProvablyFairRNG } from "@engine/shared/utils/ProvablyFairRNG";

type FullDef = NonNullable<ReturnType<typeof gameRegistry.getDefinition>>;

/** 着席 → 開始 → 合法手を最大 40 手進める（途中で詰まったら止める） */
const playout = (fullDef: FullDef) => {
  const playerCount = fullDef.maxPlayers || fullDef.minPlayers;
  const playerIds = Array.from({ length: playerCount }, (_, i) => `player-${i + 1}`);
  const engine = new UniversalEngine(fullDef.ruleset, {
    clientSeed: "c",
    serverSeed: "s",
    players: playerIds,
    playerIds,
  });
  for (const pid of playerIds) engine.dispatch({ type: "JOIN", playerId: pid });
  engine.dispatch({ type: "START", playerId: playerIds[0] });
  for (let step = 0; step < 40; step++) {
    const state = engine.getState();
    if (state.status === "FINISHED") break;
    const active = state.activePlayers?.length ? state.activePlayers : playerIds;
    let acted = false;
    for (const pid of active) {
      const legal = engine.getLegalActions(pid);
      if (legal.length > 0) {
        engine.dispatch(legal[step % legal.length]!);
        acted = true;
        break;
      }
    }
    if (!acted) break;
  }
};

const SEEDS = [
  { clientSeed: "seed-A", serverSeed: "server-A" },
  { clientSeed: "seed-B", serverSeed: "server-B" },
  { clientSeed: "seed-C", serverSeed: "server-C" },
];

describe("Ruleset Determinism (Full)", () => {
  const games = gameRegistry.getAllDefinitions();

  for (const gameDef of games) {
    for (const seed of SEEDS) {
      it(`deterministic: ${gameDef.name} (${gameDef.type}) [${seed.clientSeed}]`, () => {
        const fullDef = gameRegistry.getDefinition(gameDef.type);
        if (!fullDef) throw new Error(`Game definition not found for ${gameDef.type}`);

        const { ruleset, minPlayers, maxPlayers } = fullDef;

        const playerCount = maxPlayers || minPlayers;
        const playerIds = Array.from({ length: playerCount }, (_, i) => `player-${i + 1}`);

        assertDeterministic({
          rules: ruleset,
          options: {
            ...seed,
            players: playerIds,
            playerIds,
          },
          playerIds,
          maxSteps: 50,
        });
      });
    }
  }
});

describe("Ruleset Determinism (no Math.random, seed auto-recording)", () => {
  const games = gameRegistry.getAllDefinitions();

  for (const gameDef of games) {
    it(`never calls Math.random: ${gameDef.name} (${gameDef.type})`, () => {
      const fullDef = gameRegistry.getDefinition(gameDef.type)!;

      // ルールセットが Math.random に落ちていたらここで例外になる
      const spy = spyOn(Math, "random").mockImplementation(() => {
        throw new Error(`${gameDef.type} called Math.random()`);
      });
      try {
        playout(fullDef);
      } finally {
        spy.mockRestore();
      }
    });
  }

  it("シード未指定で作ったエンジンは、状態に記録されたシードから同じ展開を再現できること", () => {
    const def = gameRegistry.getDefinition("texas_holdem") ?? gameRegistry.getDefinition("uno");
    if (!def) throw new Error("no random game registered");
    const playerIds = ["p1", "p2"];
    const e1 = new UniversalEngine(def.ruleset, { players: playerIds, playerIds });
    const s1 = e1.getState() as InternalGameState;
    expect(s1.prngConfig?.clientSeed).toBeTruthy();
    expect(s1.prngSecret).toBeTruthy();

    // 同じシードで作り直すと初期状態（配札など）が一致する
    const e2 = new UniversalEngine(def.ruleset, {
      players: playerIds,
      playerIds,
      clientSeed: s1.prngConfig!.clientSeed,
      serverSeed: s1.prngSecret,
    });
    expect(JSON.stringify(e2.getState())).toBe(JSON.stringify(s1));

    // 別のエンジンは別のシードになる（自動生成が固定値でないこと）
    const e3 = new UniversalEngine(def.ruleset, { players: playerIds, playerIds });
    expect(e3.getState().prngConfig!.clientSeed).not.toBe(s1.prngConfig!.clientSeed);
  });
});

describe("usesRng: false の宣言", () => {
  /** playout 中に呼ばれた RNG メソッドの回数を数える */
  const countRngCalls = (fullDef: FullDef) => {
    const float = spyOn(ProvablyFairRNG.prototype, "nextFloat");
    const int = spyOn(ProvablyFairRNG.prototype, "nextInt");
    try {
      playout(fullDef);
      return float.mock.calls.length + int.mock.calls.length;
    } finally {
      float.mockRestore();
      int.mockRestore();
    }
  };

  const rngless = gameRegistry
    .getAllDefinitions()
    .map((d) => gameRegistry.getDefinition(d.type)!)
    .filter((d) => d.ruleset.usesRng === false);

  // フロントはこの宣言を見てシード入力欄を隠すので、宣言が嘘だと本来効くシードを入力できなくなる
  for (const def of rngless) {
    it(`rng を呼ばない: ${def.name} (${def.type})`, () => {
      expect(countRngCalls(def)).toBe(0);
    });
  }

  it("検出の前提: 乱数を使うゲームでは呼び出しが数えられる", () => {
    expect(countRngCalls(gameRegistry.getDefinition("uno")!)).toBeGreaterThan(0);
  });
});
