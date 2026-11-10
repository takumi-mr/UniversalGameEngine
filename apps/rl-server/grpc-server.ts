// apps/rl-server/grpc-server.ts
//
// gRPC TrainingService（game.proto）。環境の中身は @engine/shared/rl/RlEnvironment で、ここは通信の殻だけ。
// BatchSimulate は protobuf のバイト列のまま SimulationPool（simPool.ts）に渡し、Worker に分けて並列に計算する
// （読み込み・書き出しも Worker が行う。wire.ts）。
// 無認証でマスクなしの局面を返すので、学習するマシンの中だけで動かす（config.ts の RL_GRPC_HOST）。
import * as grpc from "@grpc/grpc-js";
import { applyCreateOptionsSchema, stringOption, type CreateOptionsSchema } from "@engine/sdk";
// 組み込みの拡張機能（ゲームとテンソルアダプタ）をレジストリに登録する
import { gameRegistry } from "@engine/extension-host";
import {
  RlEnvironment,
  RlInvalidActionError,
  tensorSpecOf,
  type RlTransition,
} from "@engine/shared/rl/RlEnvironment";
import type { ProtoGrpcType } from "@engine/shared/network/generated/game";
import type { TrainingServiceHandlers } from "@engine/shared/network/generated/universal_game_engine/TrainingService";
import { RL_GRPC_HOST, RL_GRPC_MAX_MESSAGE_BYTES } from "@engine/rl-server/config";
import { addEnv, getEnv, removeEnv } from "@engine/rl-server/envStore";
import { lookupGame, normalizeGameType, simulateOnce } from "@engine/rl-server/simulate";
import { SimulationPool } from "@engine/rl-server/simPool";
import { packageDefinition } from "@engine/rl-server/wire";

const protoDescriptor = grpc.loadPackageDefinition(packageDefinition) as unknown as ProtoGrpcType;
const baseService = protoDescriptor.universal_game_engine.TrainingService.service;

/**
 * BatchSimulate だけ、リクエスト・レスポンスを protobuf のバイト列のまま受け渡す（通信の形は proto のまま。
 * クライアントからは区別できない）。読み書きは SimulationPool の Worker が行う
 */
const trainingService: grpc.ServiceDefinition = {
  ...baseService,
  BatchSimulate: {
    ...baseService.BatchSimulate,
    requestDeserialize: (bytes: Buffer) => bytes,
    responseSerialize: (bytes: Uint8Array) =>
      Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
  },
  // 結果は Worker が書き出したバイト列を並べたもの（リクエストは小さいので普通に読む）
  SimulateHandles: {
    ...baseService.SimulateHandles,
    responseSerialize: (bytes: Uint8Array) =>
      Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
  },
};

/** uint64 の番号（proto-loader の longs: String なので文字列で届く）を数値にする */
const toHandle = (raw: unknown): number => {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

const batchSimulate =
  (pool: SimulationPool): grpc.handleUnaryCall<Buffer, Uint8Array> =>
  (call, callback) => {
    pool.runEncoded(call.request).then(
      (encoded) => callback(null, encoded),
      (err: unknown) =>
        callback({ code: grpc.status.INVALID_ARGUMENT, message: errorMessage(err) }),
    );
  };

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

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

/** pool が無ければ（テスト）BatchSimulate もメインスレッドで計算する。局面の番号はメインスレッドの表に覚える */
const createHandlers = (pool: SimulationPool): TrainingServiceHandlers => ({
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
      // アダプタが形を宣言していれば伝える（学習側はゲームごとの知識なしで入力・出力の形を決める）
      const spec = tensorSpecOf(found.game.adapter);
      callback(null, {
        gameId,
        actionCount: spec?.actionCount ?? 0,
        observationShape: spec ? [...spec.observationShape] : [],
      });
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

  // 1 件だけなら Worker とのやりとりの方が重いので、メインスレッドで計算する
  Simulate: (call, callback) => {
    callback(null, simulateOnce(call.request));
  },

  // バイト列のまま扱う（trainingService の BatchSimulate の読み書きを差し替えてある）
  BatchSimulate: batchSimulate(pool) as unknown as TrainingServiceHandlers["BatchSimulate"],

  CloseGame: (call, callback) => {
    const removed = removeEnv(call.request.gameId);
    callback(null, { success: true, message: removed ? "Env closed" : "Env not found" });
  },

  RegisterStates: (call, callback) => {
    const { group, gameType, stateJson } = call.request;
    if (!group || !gameType) {
      return callback({
        code: grpc.status.INVALID_ARGUMENT,
        message: "group and game_type are required",
      });
    }
    pool.registerStates(group, gameType, stateJson ?? []).then(
      (handles) => callback(null, { handles }),
      // 置き先の Worker が落ちた（次の登録では別の Worker に置く）
      (err: unknown) => callback({ code: grpc.status.UNAVAILABLE, message: errorMessage(err) }),
    );
  },

  // バイト列のまま返す（trainingService の SimulateHandles の書き出しを差し替えてある）
  SimulateHandles: ((
    call: grpc.ServerUnaryCall<{ items?: unknown[] }, Uint8Array>,
    callback: grpc.sendUnaryData<Uint8Array>,
  ) => {
    const items = (call.request.items ?? []).map((raw) => {
      const item = raw as { handle?: unknown; playerId?: string; actionId?: number };
      return {
        handle: toHandle(item.handle),
        playerId: item.playerId ?? "",
        actionId: item.actionId ?? 0,
      };
    });
    pool.simulateHandles(items).then(
      (encoded) => callback(null, encoded),
      (err: unknown) => callback({ code: grpc.status.INTERNAL, message: errorMessage(err) }),
    );
  }) as unknown as TrainingServiceHandlers["SimulateHandles"],

  GetStates: (call, callback) => {
    pool.getStates((call.request.handles ?? []).map(toHandle)).then(
      (stateJson) => callback(null, { stateJson }),
      (err: unknown) => callback({ code: grpc.status.INTERNAL, message: errorMessage(err) }),
    );
  },

  ReleaseStates: (call, callback) => {
    const { handles, groups } = call.request;
    pool.releaseStates((handles ?? []).map(toHandle), groups ?? []).then(
      () => callback(null, { success: true, message: "Released" }),
      (err: unknown) => callback({ code: grpc.status.INTERNAL, message: errorMessage(err) }),
    );
  },
});

export const startRlGrpcServer = async (
  port: number | string,
  options: { host?: string; pool?: SimulationPool } = {},
): Promise<{ server: grpc.Server; port: number }> => {
  const host = options.host ?? RL_GRPC_HOST;
  // pool が無ければ Worker 無し（メインスレッドだけ）のものを使う
  const pool =
    options.pool ?? (await SimulationPool.start({ workers: 0, minChunk: 1, extensionsDir: "" }));
  const server = new grpc.Server({
    "grpc.max_receive_message_length": RL_GRPC_MAX_MESSAGE_BYTES,
    "grpc.max_send_message_length": RL_GRPC_MAX_MESSAGE_BYTES,
  });
  server.addService(trainingService, createHandlers(pool));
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
