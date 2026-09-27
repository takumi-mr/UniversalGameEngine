// extensions/daifugo/rules/DaifugoRuleset.lifecycle.test.ts
//
// DaifugoRuleset は元々 getInitialState（部屋作成の瞬間）でしか配札しておらず、
// 本番のソケットフロー（空部屋作成 → join-game で1人ずつ着席）では、
// 全員着席する前に（playerIds が空のまま）配札が終わってしまっていた。
// この移行後は SpeedRuleset と同じ「START 時に state.players から実プレイヤーを集めて配る」
// パターンに合わせたので、そのフローを直接 UniversalEngine 経由で確認する。
import { describe, it, expect } from "bun:test";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import {
  DaifugoRuleset,
  type DaifugoState,
  type DaifugoAction,
} from "@engine/ext-daifugo/rules/DaifugoRuleset";
import { buildFullDeck } from "@engine/ext-daifugo/rules/DaifugoRuleset";

function newEngine(combineClientSeedOnStart = false) {
  return new UniversalEngine<DaifugoState, DaifugoAction>(DaifugoRuleset, {
    clientSeed: "room-seed",
    serverSeed: "server-seed",
    combineClientSeedOnStart,
  });
}

function joinAll(
  engine: UniversalEngine<DaifugoState, DaifugoAction>,
  seeds?: Record<string, string>,
) {
  for (const pId of ["a", "b", "c", "d"]) {
    engine.dispatch({ type: "JOIN", playerId: pId, clientSeed: seeds?.[pId] });
  }
}

describe("DaifugoRuleset 本番フロー（空部屋作成 → JOIN×4 → START）", () => {
  it("全員着席してから START すると、その場で54枚が4人に配られる", () => {
    const engine = newEngine();
    // 部屋作成直後は誰も着席しておらず、配札もされていない
    expect(engine.getState().hands).toEqual({});
    expect(engine.getState().playerIds).toEqual([]);

    joinAll(engine);
    expect(engine.dispatch({ type: "START", playerId: "a", timestamp: Date.now() })).toBe(true);

    const state = engine.getState();
    expect(state.status).toBe("PLAYING");
    expect(state.playerIds.sort()).toEqual(["a", "b", "c", "d"]);

    const allDealt = Object.values(state.hands).flatMap((h) => h.value);
    expect(allDealt.length).toBe(buildFullDeck().length);
    // ジョーカー2枚を含め、フルデッキと同じ構成（過不足・重複なし）で配られている
    expect(allDealt.slice().sort()).toEqual(buildFullDeck().slice().sort());
    for (const pId of state.playerIds) {
      expect(state.hands[pId].value.length).toBeGreaterThanOrEqual(13);
    }
    expect(state.activePlayers?.length).toBe(1);
  });

  it("START 後、通常どおり手を進められる（合法手が機能する）", () => {
    const engine = newEngine();
    joinAll(engine);
    engine.dispatch({ type: "START", playerId: "a", timestamp: Date.now() });

    const active = engine.getState().activePlayers![0];
    const legal = engine.getLegalActions(active);
    expect(legal.length).toBeGreaterThan(0);
    expect(engine.dispatch({ ...legal[0], playerId: active, timestamp: Date.now() })).toBe(true);
  });

  it("combineClientSeedOnStart 有効時、着席者の seed が配札結果に反映される", () => {
    const engineDefault = newEngine(true);
    joinAll(engineDefault, { a: "seed-a", b: "seed-b", c: "seed-c", d: "seed-d" });
    engineDefault.dispatch({ type: "START", playerId: "a", timestamp: Date.now() });

    const engineDifferent = newEngine(true);
    joinAll(engineDifferent, { a: "totally-different", b: "seed-b", c: "seed-c", d: "seed-d" });
    engineDifferent.dispatch({ type: "START", playerId: "a", timestamp: Date.now() });

    expect(engineDefault.getState().hands["a"].value).not.toEqual(
      engineDifferent.getState().hands["a"].value,
    );
    expect(engineDefault.getState().prngConfig?.finalized).toBe(true);
  });
});
