// extensions/werewolf/rules/WerewolfRuleset.lifecycle.test.ts
//
// WerewolfRuleset は元々 getInitialState（部屋作成の瞬間）でしか役職を配っておらず、
// 本番のソケットフロー（空部屋作成 → join-game で1人ずつ着席）では、
// 全員着席する前に（playerIds が空のまま）配役が終わってしまっていた。
// この移行後は SpeedRuleset と同じ「START 時に state.players から実プレイヤーを集めて配る」
// パターンに合わせたので、そのフローを直接 UniversalEngine 経由で確認する。
import { describe, it, expect } from "bun:test";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import {
  WerewolfRuleset,
  type WerewolfState,
  type WerewolfAction,
} from "@engine/ext-werewolf/rules/WerewolfRuleset";

const PLAYERS = ["p1", "p2", "p3", "p4", "p5"]; // minPlayers: 5

function newEngine(combineClientSeedOnStart = false) {
  return new UniversalEngine<WerewolfState, WerewolfAction>(WerewolfRuleset, {
    clientSeed: "room-seed",
    serverSeed: "server-seed",
    combineClientSeedOnStart,
  });
}

function joinAll(
  engine: UniversalEngine<WerewolfState, WerewolfAction>,
  seeds?: Record<string, string>,
) {
  for (const pId of PLAYERS) {
    engine.dispatch({ type: "JOIN", playerId: pId, clientSeed: seeds?.[pId] });
  }
}

describe("WerewolfRuleset 本番フロー（空部屋作成 → JOIN×5 → START）", () => {
  it("全員着席してから START すると、その場で役職が配られる", () => {
    const engine = newEngine();
    // 部屋作成直後は誰も着席しておらず、配役もされていない
    expect(engine.getState().playerIds).toEqual([]);
    expect(Object.keys(engine.getState().roles).length).toBe(0);

    joinAll(engine);
    expect(engine.dispatch({ type: "START", playerId: "p1", timestamp: Date.now() })).toBe(true);

    const state = engine.getState();
    expect(state.status).toBe("PLAYING");
    expect(state.playerIds.sort()).toEqual([...PLAYERS].sort());
    expect(state.alivePlayers.sort()).toEqual([...PLAYERS].sort());

    // 全員に役職が割り当たっていて、人狼が1人以上いる
    for (const pId of PLAYERS) {
      expect(state.roles[pId]).toBeDefined();
    }
    const werewolves = PLAYERS.filter((pId) => state.roles[pId].value === "werewolf");
    expect(werewolves.length).toBeGreaterThanOrEqual(1);
    expect(state.phase).toBe("NIGHT_ACTION");
  });

  it("START 後、夜のアクションが必要なプレイヤーだけがアクティブになる", () => {
    const engine = newEngine();
    joinAll(engine);
    engine.dispatch({ type: "START", playerId: "p1", timestamp: Date.now() });

    const state = engine.getState();
    expect(state.activePlayers!.length).toBeGreaterThan(0);
    for (const pId of state.activePlayers!) {
      expect(["werewolf", "seer", "guard"]).toContain(state.roles[pId].value);
    }
  });

  it("combineClientSeedOnStart 有効時、着席者の seed が役職配分に反映される", () => {
    const seedsA = { p1: "seed-1", p2: "seed-2", p3: "seed-3", p4: "seed-4", p5: "seed-5" };
    const seedsB = { ...seedsA, p1: "totally-different" };

    const engineA = newEngine(true);
    joinAll(engineA, seedsA);
    engineA.dispatch({ type: "START", playerId: "p1", timestamp: Date.now() });

    const engineB = newEngine(true);
    joinAll(engineB, seedsB);
    engineB.dispatch({ type: "START", playerId: "p1", timestamp: Date.now() });

    const rolesA = PLAYERS.map((pId) => engineA.getState().roles[pId].value);
    const rolesB = PLAYERS.map((pId) => engineB.getState().roles[pId].value);
    expect(rolesA).not.toEqual(rolesB);
    expect(engineA.getState().prngConfig?.finalized).toBe(true);
  });
});
