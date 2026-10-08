// extensions/werewolf/rules/WerewolfRuleset.lifecycle.test.ts
//
// WerewolfRuleset は元々 getInitialState（部屋作成の瞬間）でしか役職を配っておらず、
// 本番のソケットフロー（空部屋作成 → join-game で1人ずつ着席）では、
// 全員着席する前に（playerIds が空のまま）配役が終わってしまっていた。
// この移行後は SpeedRuleset と同じ「START 時に state.players から実プレイヤーを集めて配る」
// パターンに合わせたので、そのフローを直接 UniversalEngine 経由で確認する。
import { describe, it, expect } from "bun:test";
import type { Masked } from "@engine/sdk";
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

  it("START 後、夜は生存者全員がアクティブになる（手番から役職が割れない）", () => {
    const engine = newEngine();
    joinAll(engine);
    engine.dispatch({ type: "START", playerId: "p1", timestamp: Date.now() });
    expect([...engine.getState().activePlayers!].sort()).toEqual([...PLAYERS].sort());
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

/** 合法手の先頭を指して 1 日（夜 → 議論 → 投票）進める */
function playOneDay(engine: UniversalEngine<WerewolfState, WerewolfAction>) {
  const day = engine.getState().day;
  while (engine.getState().status === "PLAYING" && engine.getState().day === day) {
    const state = engine.getState();
    const pId = state.activePlayers![0]!;
    const [action] = WerewolfRuleset.getLegalActions(state, pId);
    expect(engine.dispatch({ ...action!, timestamp: 1 })).toBe(true);
  }
}

describe("WerewolfRuleset の秘匿情報（エンジンのマスク越し）", () => {
  const EIGHT = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];

  function started() {
    const engine = newEngine();
    for (const pId of EIGHT) engine.dispatch({ type: "JOIN", playerId: pId });
    engine.dispatch({ type: "START", playerId: "p1", timestamp: 1 });
    return engine;
  }

  it("村人から、占い師・霊媒師・騎士が誰か、死者の役職、護衛先が見えない", () => {
    const engine = started();
    const roles = engine.getState().roles;
    const villager = EIGHT.find((p) => roles[p]!.value === "villager")!;
    // 2 日分進めて、襲撃・処刑・占い・霊媒・護衛の記録を作る
    playOneDay(engine);
    playOneDay(engine);
    const raw = engine.getState();
    expect(raw.deadPlayers.length).toBeGreaterThan(0);

    const view = engine.getMaskedState(villager);
    const text = JSON.stringify([
      view.seerResults,
      view.mediumResults,
      view.lastGuardTarget,
      view.nightActions,
      view.wolfVotes,
      view.deadPlayers.map((d) => d.role),
    ]);
    for (const id of EIGHT) {
      // 秘匿した項目に、他のプレイヤーの ID も役職名も出てこない
      expect(text).not.toContain(`"${id}"`);
    }
    for (const role of ["werewolf", "seer", "guard", "medium", "villager"]) {
      expect(text).not.toContain(`"${role}"`);
    }
    // 占い師本人には結果が見える
    const seer = EIGHT.find((p) => roles[p]!.value === "seer")!;
    const seerView = engine.getMaskedState(seer) as unknown as Masked<WerewolfState>;
    expect(seerView.seerResults).toEqual(raw.seerResults.value);
  });

  it("9 人目以降も席の数（seats）まで座れる", () => {
    const engine = new UniversalEngine<WerewolfState, WerewolfAction>(WerewolfRuleset, {
      clientSeed: "a",
      serverSeed: "b",
      seats: 12,
    });
    for (let i = 1; i <= 12; i++) {
      expect(engine.dispatch({ type: "JOIN", playerId: `p${i}` })).toBe(true);
    }
    expect(engine.dispatch({ type: "JOIN", playerId: "p13" })).toBe(false);
    engine.dispatch({ type: "START", playerId: "p1", timestamp: 1 });
    const roles = Object.values(engine.getState().roles).map((r) => r.value);
    expect(roles.filter((r) => r === "werewolf")).toHaveLength(3);
  });

  it("対局中に 1 人抜けても対局は続き、抜けた人は死亡扱いになる", () => {
    const engine = started();
    expect(engine.dispatch({ type: "LEAVE", playerId: "p3", timestamp: 2 })).toBe(true);
    const state = engine.getState();
    expect(state.status).toBe("PLAYING");
    expect(state.alivePlayers).not.toContain("p3");
    expect(state.deadPlayers.at(-1)).toMatchObject({ playerId: "p3", cause: "left" });
    // 残りで最後まで遊べる
    while (engine.getState().status === "PLAYING") playOneDay(engine);
    expect(WerewolfRuleset.checkWinCondition(engine.getState()).isFinished).toBe(true);
  });
});
