// apps/rl-server/simulate.ts
//
// Simulate の 1 件分（gRPC のメッセージの形）。メインスレッドと Simulate の Worker（sim-worker.ts）が同じものを使う。
// エンジンの使い回し（RlSimulator）はスレッドごと（モジュールごと）に持つ。
// 組み込みの拡張機能（ゲームとテンソルアダプタ）は @engine/extension-host を import した時点でレジストリに入る
import { aiTensorRegistry, gameRegistry } from "@engine/extension-host";
import { RlSimulator, type RlGame } from "@engine/shared/rl/RlEnvironment";
import type { SimulateRequest } from "@engine/shared/network/generated/universal_game_engine/SimulateRequest";
import type { SimulateResponse } from "@engine/shared/network/generated/universal_game_engine/SimulateResponse";

export const normalizeGameType = (type: string) => type.toLowerCase().replace(/-/g, "_");

export type GameLookup = { ok: true; key: string; game: RlGame } | { ok: false; error: string };

/** 現行の定義とテンソルアダプタ。key は Simulate のエンジンを使い回す単位（ゲームと版） */
export function lookupGame(rawType: string): GameLookup {
  const type = normalizeGameType(rawType);
  const def = gameRegistry.getDefinition(type);
  if (!def) return { ok: false, error: `Unknown game type: ${rawType}` };
  const adapter = def.tensorAdapter ?? aiTensorRegistry.getAdapter(type);
  if (!adapter) return { ok: false, error: "AI Tensor Adapter not found for this game type" };
  return { ok: true, key: `${type}@${def.version}`, game: { ruleset: def.ruleset, adapter } };
}

const simulator = new RlSimulator();

const failed = (error: string): SimulateResponse => ({
  stateJson: "",
  stateTensor: [],
  legalActionIds: [],
  reward: 0,
  isFinished: false,
  activePlayers: [],
  error,
});

/** 1 件を適用する。失敗（不正な手・壊れた局面・ルールの例外）は例外にせず error に入れる（Batch で個別に返すため） */
export function simulateOnce(req: SimulateRequest): SimulateResponse {
  try {
    const found = lookupGame(req.gameType ?? "");
    if (!found.ok) return failed(found.error);
    if (!req.stateJson) return failed("state_json is required");
    const result = simulator.simulate(
      found.key,
      found.game,
      req.stateJson,
      req.playerId ?? "",
      req.actionId ?? 0,
    );
    if (!result.ok) return failed(result.error);
    const { ok: _ok, ...transition } = result;
    return { ...transition, error: "" };
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err));
  }
}
