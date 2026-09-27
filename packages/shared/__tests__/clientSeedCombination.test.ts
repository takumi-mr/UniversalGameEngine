// packages/shared/__tests__/clientSeedCombination.test.ts
//
// combineClientSeedOnStart: 複数プレイヤーが JOIN 時に提出した clientSeed を、
// 全員着席 → START のタイミングで決定的に合成する機能の検証。
// SpeedRuleset は「START 時に state.players から実プレイヤーを集めて配札する」正しいパターンを
// 既に持っているので、ルールセット側の変更なしにこの機能の効果を確認できる。
import { describe, it, expect } from "bun:test";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import {
  SpeedRuleset,
  type SpeedState,
  type SpeedAction,
} from "@engine/ext-speed/rules/SpeedRuleset";
import { combineClientSeed } from "@engine/shared/utils/combineClientSeed";

const START = { type: "START" as const, playerId: "p1", timestamp: 1 };

function newEngine(combineClientSeedOnStart: boolean) {
  return new UniversalEngine<SpeedState, SpeedAction>(SpeedRuleset, {
    clientSeed: "room-seed",
    serverSeed: "server-seed",
    combineClientSeedOnStart,
  });
}

describe("combineClientSeedOnStart", () => {
  it("フラグ未指定なら JOIN の clientSeed を無視し、従来どおりの挙動になる", () => {
    const engine = newEngine(false);
    engine.dispatch({ type: "JOIN", playerId: "p1", clientSeed: "seed-a" });
    engine.dispatch({ type: "JOIN", playerId: "p2", clientSeed: "seed-b" });
    engine.dispatch(START);

    const state = engine.getState();
    expect(state.status).toBe("PLAYING");
    expect(state.prngConfig?.clientSeed).toBe("room-seed");
    expect(state.prngConfig?.contributions).toBeUndefined();
    expect(state.prngConfig?.finalized).toBeUndefined();
  });

  it("全員分の clientSeed を合成し、finalized を一度だけ立てる", () => {
    const engine = newEngine(true);
    engine.dispatch({ type: "JOIN", playerId: "p1", clientSeed: "seed-a" });
    engine.dispatch({ type: "JOIN", playerId: "p2", clientSeed: "seed-b" });
    engine.dispatch(START);

    const state = engine.getState();
    expect(state.status).toBe("PLAYING");
    expect(state.prngConfig?.finalized).toBe(true);
    expect(state.prngConfig?.contributions).toEqual({ p1: "seed-a", p2: "seed-b" });
    const expected = combineClientSeed("room-seed", { p1: "seed-a", p2: "seed-b" });
    expect(state.prngConfig?.clientSeed).toBe(expected);
    expect(state.prngConfig?.clientSeed).not.toBe("room-seed");
  });

  it("参加順に依存しない（誰が先に JOIN しても合成結果は同じ）", () => {
    const engineAB = newEngine(true);
    engineAB.dispatch({ type: "JOIN", playerId: "p1", clientSeed: "seed-a" });
    engineAB.dispatch({ type: "JOIN", playerId: "p2", clientSeed: "seed-b" });
    engineAB.dispatch(START);

    const engineBA = newEngine(true);
    engineBA.dispatch({ type: "JOIN", playerId: "p2", clientSeed: "seed-b" });
    engineBA.dispatch({ type: "JOIN", playerId: "p1", clientSeed: "seed-a" });
    engineBA.dispatch(START);

    expect(engineAB.getState().prngConfig?.clientSeed).toBe(
      engineBA.getState().prngConfig?.clientSeed,
    );
  });

  it("貢献内容が変われば実際の配札結果も変わる（rng配線が効いている証拠）", () => {
    const engineA = newEngine(true);
    engineA.dispatch({ type: "JOIN", playerId: "p1", clientSeed: "seed-a" });
    engineA.dispatch({ type: "JOIN", playerId: "p2", clientSeed: "seed-b" });
    engineA.dispatch(START);

    const engineB = newEngine(true);
    engineB.dispatch({ type: "JOIN", playerId: "p1", clientSeed: "totally-different" });
    engineB.dispatch({ type: "JOIN", playerId: "p2", clientSeed: "seed-b" });
    engineB.dispatch(START);

    const handsA = engineA.getState().hands["p1"].value;
    const handsB = engineB.getState().hands["p1"].value;
    expect(handsA).not.toEqual(handsB);
  });

  it("誰も clientSeed を提出しなくても（全AI等）合成は縮退的に成功する", () => {
    const engine = newEngine(true);
    engine.dispatch({ type: "JOIN", playerId: "p1" });
    engine.dispatch({ type: "JOIN", playerId: "p2" });
    engine.dispatch(START);

    const state = engine.getState();
    expect(state.status).toBe("PLAYING");
    expect(state.prngConfig?.finalized).toBe(true);
    expect(state.prngConfig?.contributions).toEqual({});
    expect(state.prngConfig?.clientSeed).toBe(combineClientSeed("room-seed", {}));
  });

  it("2回目の START では再合成しない（finalized ガード）", () => {
    const engine = newEngine(true);
    engine.dispatch({ type: "JOIN", playerId: "p1", clientSeed: "seed-a" });
    engine.dispatch({ type: "JOIN", playerId: "p2", clientSeed: "seed-b" });
    engine.dispatch(START);
    const firstSeed = engine.getState().prngConfig?.clientSeed;

    // 既に PLAYING なので isValidAction は false になり、組み込みフォールバックも
    // status==="WAITING" 条件を満たさないため何も起きないはずだが、
    // 万一 finalize が再実行されても値が変わらないことを保証する
    engine.dispatch(START);
    expect(engine.getState().prngConfig?.clientSeed).toBe(firstSeed);
  });
});
