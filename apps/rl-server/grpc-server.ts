// apps/rl-server/grpc-server.ts
//
// gRPC TrainingService（game.proto）。環境の中身は @engine/shared/rl/RlEnvironment で、ここは通信の殻だけ。
// 無認証でマスクなしの局面を返すので、学習するマシンの中だけで動かす（config.ts の RL_GRPC_HOST）。
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import path from "path";
import { applyCreateOptionsSchema, stringOption, type CreateOptionsSchema } from "@engine/sdk";
// 組み込みの拡張機能（ゲームとテンソルアダプタ）をレジストリに登録する
import { aiTensorRegistry, gameRegistry } from "@engine/extension-host";
import {
  RlEnvironment,
  RlInvalidActionError,
  RlSimulator,
  type RlGame,
  type RlTransition,
} from "@engine/shared/rl/RlEnvironment";
import type { ProtoGrpcType } from "@engine/shared/network/generated/game";
import type { TrainingServiceHandlers } from "@engine/shared/network/generated/universal_game_engine/TrainingService";
import type { SimulateRequest } from "@engine/shared/network/generated/universal_game_engine/SimulateRequest";
import type { SimulateResponse } from "@engine/shared/network/generated/universal_game_engine/SimulateResponse";
import { RL_GRPC_HOST } from "@engine/rl-server/config";
import { addEnv, getEnv, removeEnv } from "@engine/rl-server/envStore";

const PROTO_PATH = path.resolve(__dirname, "../../packages/shared/network/game.proto");

const packageDefinition = protoLoader.loadSync(PROTO_PATH, {
  keepCase: false,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});
const protoDescriptor = grpc.loadPackageDefinition(packageDefinition) as unknown as ProtoGrpcType;

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const normalizeGameType = (type: string) => type.toLowerCase().replace(/-/g, "_");

type GameLookup = { ok: true; key: string; game: RlGame } | { ok: false; error: string };

/** 現行の定義とテンソルアダプタ。key は Simulate のエンジンを使い回す単位（ゲームと版） */
function lookupGame(rawType: string): GameLookup {
  const type = normalizeGameType(rawType);
  const def = gameRegistry.getDefinition(type);
  if (!def) return { ok: false, error: `Unknown game type: ${rawType}` };
  const adapter = def.tensorAdapter ?? aiTensorRegistry.getAdapter(type);
  if (!adapter) return { ok: false, error: "AI Tensor Adapter not found for this game type" };
  return { ok: true, key: `${type}@${def.version}`, game: { ruleset: def.ruleset, adapter } };
}

/**
 * 環境の options: ゲームの部屋作成の設定（createOptions）と clientSeed。
 * 学習ループは信頼できる呼び出し元だが、値の型・範囲はゲームサーバーと同じ部品で確かめる（壊れた設定でルールを落とさない）
 */
function envOptions(type: string, raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const def = gameRegistry.getDefinition(normalizeGameType(type));
  const schema: CreateOptionsSchema = {
    ...(def?.createOptions ?? {}),
    clientSeed: stringOption(128),
  };
  const { options, dropped } = applyCreateOptionsSchema(
    schema,
    raw as Record<string, unknown>,
    def?.refineCreateOptions,
  );
  if (dropped.length > 0)
    console.warn(`[rl-server] Dropped options for ${type}: ${dropped.join(", ")}`);
  return options;
}

const simulator = new RlSimulator();

function simulateOnce(req: SimulateRequest): SimulateResponse {
  const fail = (error: string): SimulateResponse => ({
    stateJson: "",
    stateTensor: [],
    legalActionIds: [],
    reward: 0,
    isFinished: false,
    activePlayers: [],
    error,
  });
  const found = lookupGame(req.gameType ?? "");
  if (!found.ok) return fail(found.error);
  if (!req.stateJson) return fail("state_json is required");
  const result = simulator.simulate(
    found.key,
    found.game,
    req.stateJson,
    req.playerId ?? "",
    req.actionId ?? 0,
  );
  if (!result.ok) return fail(result.error);
  const { ok: _ok, ...transition } = result;
  return { ...transition, error: "" };
}

type StatusCallback = (err: Partial<grpc.StatusObject> & { message?: string }) => void;

/** Reset / Step の失敗を gRPC のステータスにする */
function transitionError(err: unknown, callback: StatusCallback): void {
  if (err instanceof RlInvalidActionError) {
    callback({ code: grpc.status.INVALID_ARGUMENT, message: err.message });
    return;
  }
  callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
}

const envNotFound = (callback: StatusCallback) =>
  callback({
    code: grpc.status.NOT_FOUND,
    message: "Env not found (it may have been dropped after being idle); call CreateGame again",
  });

const handlers: TrainingServiceHandlers = {
  CreateGame: (call, callback) => {
    const { gameType, optionsJson } = call.request;
    if (!gameType) {
      return callback({ code: grpc.status.INVALID_ARGUMENT, message: "game_type is required" });
    }
    const found = lookupGame(gameType);
    if (!found.ok) {
      const code = gameRegistry.getDefinition(normalizeGameType(gameType))
        ? grpc.status.UNIMPLEMENTED
        : grpc.status.NOT_FOUND;
      return callback({ code, message: found.error });
    }
    let raw: unknown;
    try {
      raw = JSON.parse(optionsJson || "{}");
    } catch {
      return callback({
        code: grpc.status.INVALID_ARGUMENT,
        message: "options_json is not valid JSON",
      });
    }
    try {
      const env = new RlEnvironment(found.game, envOptions(gameType, raw));
      const gameId = addEnv(env);
      if (!gameId) {
        return callback({
          code: grpc.status.RESOURCE_EXHAUSTED,
          message: "Too many envs; close unused ones with CloseGame (or raise RL_MAX_ENVS)",
        });
      }
      callback(null, { gameId });
    } catch (err) {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
    }
  },

  Reset: (call, callback) => {
    const { gameId, playerIds } = call.request;
    const env = getEnv(gameId);
    if (!env) return envNotFound(callback);
    let t: RlTransition;
    try {
      t = env.reset(playerIds);
    } catch (err) {
      return transitionError(err, callback);
    }
    callback(null, {
      initialStateTensor: t.stateTensor,
      initialLegalActionIds: t.legalActionIds,
      activePlayers: t.activePlayers,
      stateJson: t.stateJson,
    });
  },

  Step: (call, callback) => {
    const { gameId, playerId, actionId } = call.request;
    const env = getEnv(gameId);
    if (!env) return envNotFound(callback);
    let t: RlTransition;
    try {
      t = env.step(playerId, actionId);
    } catch (err) {
      return transitionError(err, callback);
    }
    callback(null, {
      nextStateTensor: t.stateTensor,
      legalActionIds: t.legalActionIds,
      reward: t.reward,
      isFinished: t.isFinished,
      activePlayers: t.activePlayers,
      stateJson: t.stateJson,
    });
  },

  Simulate: (call, callback) => {
    try {
      callback(null, simulateOnce(call.request));
    } catch (err) {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
    }
  },

  BatchSimulate: (call, callback) => {
    try {
      callback(null, { items: (call.request.items ?? []).map(simulateOnce) });
    } catch (err) {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
    }
  },

  CloseGame: (call, callback) => {
    const removed = removeEnv(call.request.gameId);
    callback(null, { success: true, message: removed ? "Env closed" : "Env not found" });
  },
};

export const startRlGrpcServer = (
  port: number | string,
  host: string = RL_GRPC_HOST,
): Promise<{ server: grpc.Server; port: number }> => {
  const server = new grpc.Server();
  server.addService(protoDescriptor.universal_game_engine.TrainingService.service, handlers);
  return new Promise((resolve, reject) => {
    server.bindAsync(`${host}:${port}`, grpc.ServerCredentials.createInsecure(), (err, bound) => {
      if (err) {
        console.error(`[rl-server] Failed to bind: ${err.message}`);
        return reject(err);
      }
      console.log(`🧠 RL TrainingService running on ${host}:${bound}`);
      resolve({ server, port: bound });
    });
  });
};
