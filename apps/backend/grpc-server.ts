// apps/backend/grpc-server.ts
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import path from "path";
import { randomUUID } from "crypto";
import { isRlMode } from "@engine/backend/config";
import { extractBearerToken, verifyUserToken } from "@engine/backend/auth/token";
import { authenticateBotToken } from "@engine/backend/bots/service";
import { findBotSeats, startBotPresence } from "@engine/backend/bots/presence";
import {
  createSession,
  ensureSession,
  withSession,
  normalizeGameType,
  sessionDefinition,
} from "@engine/backend/store/sessionStore";
import { gameRegistry } from "@engine/extension-host";
import { aiTensorRegistry } from "@engine/extension-host";
// 組み込みテンソルアダプタ（reversi 等）を aiTensorRegistry に登録する
import "@engine/extension-host";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import type { BaseGameAction, BaseGameState, AnyRuleset } from "@engine/sdk";
import { GrpcBotPlayer } from "@engine/shared/ai/AIPlayer/GrpcBotPlayer";
import { encodeBotTurn } from "@engine/backend/ai/botFactory";
import { engineOptionsFor, sanitizeCreateOptions } from "@engine/backend/gameOptions";
import { createGameLimiter, isCreateOptionsWithinLimit } from "@engine/backend/rateLimiter";
import { deliverChat } from "@engine/backend/chat";
import type { ProtoGrpcType } from "@engine/shared/network/generated/game";
import type { GameServiceHandlers } from "@engine/shared/network/generated/universal_game_engine/GameService";
import type { CreateGameRequest__Output } from "@engine/shared/network/generated/universal_game_engine/CreateGameRequest";
import type { SimulateRequest } from "@engine/shared/network/generated/universal_game_engine/SimulateRequest";
import type { SimulateResponse } from "@engine/shared/network/generated/universal_game_engine/SimulateResponse";
import {
  getIoInstance,
  scheduleRoomCleanup,
  clearRoomCleanup,
} from "@engine/backend/socket/roomManager";
import { streamManager } from "@engine/backend/network/StreamManager";
import { ensureGameType, isGameTypeCreatable } from "@engine/backend/extensions/installedBundles";

const PROTO_PATH = path.resolve(__dirname, "../../packages/shared/network/game.proto");

const packageDefinition = protoLoader.loadSync(PROTO_PATH, {
  keepCase: false,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});

const protoDescriptor = grpc.loadPackageDefinition(packageDefinition) as unknown as ProtoGrpcType;
const universal_game_engine = protoDescriptor.universal_game_engine;

/** 例外からクライアントへ返すメッセージを取り出す */
const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * 認証済みの呼び出し元。
 * - ユーザーの JWT: { userId }
 * - 登録済みボットのトークン（`ugeb_...`）: { userId: 所有者, botId }。ボット用 RPC（ServeBot / WaitForTurn / SubmitTurn）にしか使えない
 * - RL_MODE でトークンなし: { userId: "anonymous" }
 */
interface Principal {
  userId: string;
  botId?: string;
}

/**
 * 認証はメタデータ（`authorization: Bearer <token>`）だけを見る（Unary / ストリームのどちらの call でも可）。
 * トークンなしは RL_MODE のときだけ "anonymous" として通す（学習ループ・ローカルのボット配信はログインしない）。
 * それ以外ではトークンなし・無効のどちらも null（UNAUTHENTICATED）。
 */
const authenticate = async (call: { metadata: grpc.Metadata }): Promise<Principal | null> => {
  const metadata = call.metadata.get("authorization");
  if (metadata.length === 0) return isRlMode() ? { userId: "anonymous" } : null;
  const token = extractBearerToken(String(metadata[0]));
  if (!token) return null;
  const bot = await authenticateBotToken(token);
  if (bot) return { userId: bot.ownerUserId, botId: bot.id };
  const userId = verifyUserToken(token);
  return userId ? { userId } : null;
};

type StatusCallback = (err: Partial<grpc.StatusObject> & { message?: string }) => void;
type ErrorEmitter = { emit: (event: "error", err: Error) => boolean };

const UNAUTHENTICATED_MESSAGE =
  "Missing or invalid authorization token (log in via POST /auth/login and send `authorization: Bearer <token>` metadata)";
const BOT_TOKEN_FORBIDDEN_MESSAGE =
  "Bot tokens can only be used for ServeBot / WaitForTurn / SubmitTurn";

/** ステータスを Error にする（ストリームは "error" イベントで返す） */
const statusError = (code: grpc.status, message: string): Error =>
  Object.assign(new Error(message), { code });

/** Unary RPC 用: 認証に失敗していれば UNAUTHENTICATED を返して true */
const unauthenticated = (auth: Principal | null, callback: StatusCallback): auth is null => {
  if (auth) return false;
  callback({ code: grpc.status.UNAUTHENTICATED, message: UNAUTHENTICATED_MESSAGE });
  return true;
};
/**
 * ストリーム RPC 用: 認証に失敗していればストリームを UNAUTHENTICATED で閉じて true。
 * grpc-js のサーバーストリームは "error" イベントでステータスを送って終了する（`destroy(err)` だとステータスが
 * 送られず、クライアントが待ち続ける）。
 */
const unauthenticatedStream = (auth: Principal | null, call: ErrorEmitter): auth is null => {
  if (auth) return false;
  call.emit("error", statusError(grpc.status.UNAUTHENTICATED, UNAUTHENTICATED_MESSAGE));
  return true;
};
/** ユーザー用 RPC にボットトークンで来たら PERMISSION_DENIED を返して true */
const botTokenForbidden = (auth: Principal, callback: StatusCallback): boolean => {
  if (!auth.botId) return false;
  callback({ code: grpc.status.PERMISSION_DENIED, message: BOT_TOKEN_FORBIDDEN_MESSAGE });
  return true;
};
const botTokenForbiddenStream = (auth: Principal, call: ErrorEmitter): boolean => {
  if (!auth.botId) return false;
  call.emit("error", statusError(grpc.status.PERMISSION_DENIED, BOT_TOKEN_FORBIDDEN_MESSAGE));
  return true;
};

/**
 * WaitForTurn / SubmitTurn のオーナー確認。席が登録済みボットのものなら、そのボットのトークンでしか操作できない。
 * 登録済みボットでない gRPC External の席は認証済みなら誰でも操作できる（部屋の作成者がそう選んだ席）
 */
const seatDeniedFor = (
  session: { server: { bots: { playerId: string; botId?: string }[] } },
  playerId: string,
  auth: Principal,
): string | null => {
  const spec = session.server.bots.find((b) => b.playerId === playerId);
  if (spec?.botId && spec.botId !== auth.botId) {
    return "This seat belongs to a registered bot; use that bot's token";
  }
  return null;
};

// Simulate 用のエンジンをゲームタイプごとに使い回す。
// 生成コストが 1 回あたり約 25µs と大きく、ハンドラは同期実行なので共有しても安全。
// ハッシュ計算は探索には不要なので autoHash を切っておく。
type SimulationEngine = UniversalEngine<BaseGameState, BaseGameAction>;
const simulationEngines = new Map<string, SimulationEngine>();
const getSimulationEngine = (gameType: string, ruleset: AnyRuleset): SimulationEngine => {
  const cached = simulationEngines.get(gameType);
  if (cached) return cached;
  const engine: SimulationEngine = new UniversalEngine<BaseGameState, BaseGameAction>(ruleset, {
    autoHash: false,
  });
  simulationEngines.set(gameType, engine);
  return engine;
};

/**
 * 任意の局面に 1 手適用する（木探索用・セッション不要）。
 * 使い捨ての UniversalEngine に局面を載せて dispatch するため、RNG や終局処理はエンジンと同じ挙動になる。
 * 失敗は例外ではなく response.error で返す（BatchSimulate で個別に失敗を伝えるため）。
 */
const simulateOnce = (req: SimulateRequest): SimulateResponse => {
  const gameType = (req.gameType ?? "").toLowerCase().replace(/-/g, "_");
  const playerId = req.playerId ?? "";
  const actionId = req.actionId ?? 0;
  const fail = (error: string): SimulateResponse => ({
    stateJson: "",
    stateTensor: [],
    legalActionIds: [],
    reward: 0,
    isFinished: false,
    activePlayers: [],
    error,
  });

  const def = gameRegistry.getDefinition(gameType);
  if (!def) return fail(`Unknown game type: ${req.gameType}`);
  const adapter = aiTensorRegistry.getAdapter(gameType);
  if (!adapter) return fail("AI Tensor Adapter not found for this game type");
  if (!req.stateJson) return fail("state_json is required");

  let state: BaseGameState;
  try {
    state = JSON.parse(req.stateJson);
  } catch {
    return fail("state_json is not valid JSON");
  }

  const engine = getSimulationEngine(gameType, def.ruleset);
  engine.loadState(state);

  let action: BaseGameAction;
  try {
    action = adapter.decodeAction(engine.getState(), actionId, playerId);
  } catch (err) {
    return fail(errorMessage(err));
  }
  action.playerId = playerId;
  if (!engine.dispatch(action)) return fail("Invalid action or not your turn");

  const nextState = engine.getState();
  const winResult = def.ruleset.checkWinCondition(nextState);
  const isFinished = winResult.isFinished;
  const activePlayers = nextState.activePlayers || [];

  let reward = 0;
  if (isFinished) {
    if (winResult.winnerIds?.includes(playerId)) reward = 1.0;
    else if (winResult.winnerIds && winResult.winnerIds.length > 0) reward = -1.0;
    else reward = 0.5;
    // 終局時はエンジンがハッシュ履歴に追記する。使い回しで無限に増えないよう切り詰める
    engine.takeSnapshot();
  }

  const observerId = !isFinished && activePlayers.length > 0 ? activePlayers[0] : playerId;
  return {
    stateJson: JSON.stringify(nextState),
    stateTensor: adapter.encodeState(nextState, observerId),
    legalActionIds: isFinished ? [] : adapter.encodeLegalActions(nextState, observerId),
    reward,
    isFinished,
    activePlayers,
    error: "",
  };
};

/** RL 専用 RPC のガード。RL_MODE でなければ PERMISSION_DENIED を返し、ハンドラ本体は実行しない */
const requireRlMode = (
  callback: (err: Partial<grpc.StatusObject> & { message?: string }) => void,
): boolean => {
  if (isRlMode()) return true;
  callback({
    code: grpc.status.PERMISSION_DENIED,
    message: "This RPC is only available when the server runs with RL_MODE=true",
  });
  return false;
};

const gameServiceHandlers: GameServiceHandlers = {
  CreateGame: async (call, callback) => {
    const auth = await authenticate(call);
    if (unauthenticated(auth, callback) || botTokenForbidden(auth, callback)) return;
    const userId = auth.userId;

    // gameType と game_type、どちらの形式でリクエストが来ても受け取れるようにする
    const req = call.request as CreateGameRequest__Output & {
      game_type?: string;
      options_json?: string;
    };
    const rawGameType = req.gameType || req.game_type;
    const rawOptionsJson = req.optionsJson || req.options_json;

    // もしgameTypeが指定されていなかった場合のエラーハンドリング
    if (!rawGameType) {
      return callback({
        code: grpc.status.INVALID_ARGUMENT,
        message: "game_type is required",
      });
    }

    // 別のインスタンスでインストールされたばかりのゲームならストアに追いつく
    await ensureGameType(rawGameType.toLowerCase());
    const def = gameRegistry.getDefinition(rawGameType.toLowerCase());

    if (!def || !isGameTypeCreatable(def.type))
      return callback({
        code: grpc.status.NOT_FOUND,
        message: `Unknown game type: ${rawGameType}`,
      });

    // 部屋の乱造を防ぐ（Socket.io の request-create-game と同じ制限）。
    // RL_MODE は学習ループが環境の数だけ一斉に部屋を作るので対象外（本番では無効なモード）
    if (!isRlMode() && !createGameLimiter.tryAcquire(userId)) {
      return callback({
        code: grpc.status.RESOURCE_EXHAUSTED,
        message: "Too many rooms created. Please wait a moment.",
      });
    }
    if (!isCreateOptionsWithinLimit(rawOptionsJson)) {
      return callback({
        code: grpc.status.INVALID_ARGUMENT,
        message: "options_json is too large",
      });
    }

    try {
      // 部屋 ID は推測できない UUID にする
      const gameId = randomUUID();
      const gameType = normalizeGameType(rawGameType);
      // クライアントの options は許可リストを通す（serverSeed や initialScores 等は捨てる）
      const options = sanitizeCreateOptions(gameType, JSON.parse(rawOptionsJson || "{}"));
      const engine = new UniversalEngine(def.ruleset, engineOptionsFor(options));
      const { server } = createSession(gameId, engine, gameType);
      // 他のインスタンスからも見えるように保存する
      await server.commit();

      await scheduleRoomCleanup(gameId);
      callback(null, { gameId: gameId });
    } catch (err) {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
    }
  },

  DispatchAction: async (call, callback) => {
    const auth = await authenticate(call);
    if (unauthenticated(auth, callback) || botTokenForbidden(auth, callback)) return;
    const userId = auth.userId;

    const { gameId, action } = call.request;
    const session = await ensureSession(gameId);
    if (!session)
      return callback({
        code: grpc.status.NOT_FOUND,
        message: "Game session not found",
      });

    try {
      const payload = action?.payloadJson ? JSON.parse(action.payloadJson) : {};
      const success = await session.server.dispatchAction(userId, {
        ...payload,
        type: action?.type,
      });
      if (success) {
        callback(null, { success: true, message: "Action dispatched" });
      } else {
        callback(null, {
          success: false,
          message: "Invalid action or not your turn",
        });
      }
    } catch (err) {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
    }
  },

  SendChat: async (call, callback) => {
    const auth = await authenticate(call);
    if (unauthenticated(auth, callback) || botTokenForbidden(auth, callback)) return;
    const userId = auth.userId;

    const { gameId, message, channel, recipientId } = call.request;
    const session = await ensureSession(gameId);
    if (!session)
      return callback({
        code: grpc.status.NOT_FOUND,
        message: "Game session not found",
      });

    // 判定・配信範囲は Socket.io の send-chat と共通（chat.ts）。
    // private はプレイヤーだけが送れ、宛先指定なら送信者と宛先にしか届かない
    try {
      const delivered = await deliverChat(getIoInstance(), gameId, session, {
        userId,
        message,
        channel,
        recipientId,
      });
      if (delivered) {
        callback(null, { success: true, message: "Chat sent" });
      } else {
        callback(null, { success: false, message: "Chat not delivered" });
      }
    } catch (err) {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
    }
  },

  StreamEvents: async (call) => {
    const auth = await authenticate(call);
    if (unauthenticatedStream(auth, call) || botTokenForbiddenStream(auth, call)) return;
    const userId = auth.userId;

    const { gameId } = call.request;
    streamManager.addStream(gameId, userId, call);

    // 初回の状態を送信（別インスタンスで作られた対局でもストアから復元できる）
    const session = await ensureSession(gameId);
    if (session) {
      const state = session.server.engine.getState();
      const players = state.players
        ? (Object.values(state.players).filter(Boolean) as string[])
        : [];
      call.write({
        joined: {
          assignedPlayerId: userId,
          gameId: gameId,
        },
      });
      call.write({
        stateUpdate: {
          stateJson: JSON.stringify(session.server.engine.getMaskedState(userId)),
          metadata: {
            playerCount: players.length,
            activePlayers: players,
          },
        },
      });
    }

    call.on("cancelled", () => {
      streamManager.removeStream(gameId, call);
    });
  },

  Reset: async (call, callback) => {
    if (!requireRlMode(callback)) return;
    const { gameId, playerIds } = call.request;

    // ロックの中で初期化 → 保存する（Step と同じく、どのインスタンスでも同じ結果になる）
    const handled = await withSession(gameId, async (session) => {
      // 部屋を作ったときの版の定義・アダプタ（拡張機能を更新しても観測・行動 ID の形を変えない）
      const def = sessionDefinition(session);
      const adapter = def?.tensorAdapter ?? aiTensorRegistry.getAdapter(session.type);
      if (!def)
        return callback({
          code: grpc.status.INTERNAL,
          message: "Ruleset not found",
        });
      if (!adapter)
        return callback({
          code: grpc.status.UNIMPLEMENTED,
          message: "AI Tensor Adapter not found for this game type",
        });

      // 1. エンジンの状態を初期状態に戻す
      const engine = session.server.engine;
      engine.loadState(def.ruleset.getInitialState(engine.options));
      const state = engine.getState();

      // 2. 全席にプレイヤーを着席させ、即座に Step 可能な PLAYING 状態にする
      //    （Socket.io の join-game を経由しない RL クライアント向け）
      //    着席・開始はエンジンの組み込み JOIN / START で行う
      if (state.players) {
        const slotKeys = Object.keys(state.players);
        const seated = slotKeys.map((_, i) => playerIds?.[i] || `player_${i + 1}`);
        slotKeys.forEach((slotKey, i) => {
          engine.dispatch({ type: "JOIN", playerId: seated[i], slot: slotKey });
        });
        if (engine.getState().status === "WAITING") {
          engine.dispatch({ type: "START", playerId: seated[0], timestamp: Date.now() });
        }
      }
      await session.server.commit();
      const started = engine.getState();

      // 3. 学習ループ中に「空室」として掃除されないよう、予約を張り直す
      await clearRoomCleanup(gameId);
      await scheduleRoomCleanup(gameId);

      const activePlayers = started.activePlayers || [];

      // 4. 状態をAI用テンソル（数値配列）に変換
      const perspectivePlayerId = activePlayers.length > 0 ? activePlayers[0] : "";

      const stateTensor = adapter.encodeState(started, perspectivePlayerId);
      const legalActionIds =
        activePlayers.length > 0 ? adapter.encodeLegalActions(started, perspectivePlayerId) : [];

      callback(null, {
        initialStateTensor: stateTensor,
        initialLegalActionIds: legalActionIds,
        activePlayers: activePlayers,
        stateJson: JSON.stringify(started),
      });
      return true;
    }).catch((err: unknown) => {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
      return true;
    });

    if (handled === null) {
      callback({
        code: grpc.status.NOT_FOUND,
        message: "Game session not found",
      });
    }
  },

  Step: async (call, callback) => {
    if (!requireRlMode(callback)) return;
    const { gameId, playerId, actionId } = call.request;
    const session = await ensureSession(gameId);
    if (!session)
      return callback({
        code: grpc.status.NOT_FOUND,
        message: "Game session not found",
      });

    try {
      // 部屋を作ったときの版の定義・アダプタ（拡張機能を更新しても観測・行動 ID の形を変えない）
      const def = sessionDefinition(session);
      const adapter = def?.tensorAdapter ?? aiTensorRegistry.getAdapter(session.type);
      if (!def)
        return callback({
          code: grpc.status.INTERNAL,
          message: "Ruleset not found",
        });
      if (!adapter)
        return callback({
          code: grpc.status.UNIMPLEMENTED,
          message: "AI Tensor Adapter not found for this game type",
        });

      // 別インスタンスが進めた局面に対して decode するため、先にストアと同期する
      await session.server.refreshFromStore();
      const state = session.server.engine.getState();

      // 1. 行動インデックス(actionId)を実際のGameActionオブジェクトに復元する
      const action = adapter.decodeAction(state, actionId, playerId);

      // 2. アクションの適用（ロック → dispatch → 保存 → 配信）
      const success = await session.server.dispatchAction(playerId, action);
      if (!success) {
        return callback({
          code: grpc.status.INVALID_ARGUMENT,
          message: "Invalid action or not your turn",
        });
      }

      // 3. 次の状態と勝敗の確認
      const nextState = session.server.engine.getState();
      const winResult = def.ruleset.checkWinCondition(nextState);
      const isFinished = winResult.isFinished;

      // 4. 報酬の計算（例: 勝ち=1, 負け=-1, 引き分け=0.5）
      let reward = 0;
      if (isFinished) {
        if (winResult.winnerIds?.includes(playerId)) {
          reward = 1.0;
        } else if (winResult.winnerIds && winResult.winnerIds.length > 0) {
          reward = -1.0;
        } else {
          reward = 0.5; // 引き分け
        }
      }

      const activePlayers = nextState.activePlayers || [];

      // 5. 次の状態のテンソルと合法手リストを取得
      //    自己対戦ループでは 1 クライアントが全員を操作するため、
      //    「次に行動するプレイヤー」の視点で観測を返す（終局時は手を指した本人の視点）
      const observerId = !isFinished && activePlayers.length > 0 ? activePlayers[0] : playerId;
      const stateTensor = adapter.encodeState(nextState, observerId);
      const legalActionIds = isFinished ? [] : adapter.encodeLegalActions(nextState, observerId);

      callback(null, {
        nextStateTensor: stateTensor,
        legalActionIds: legalActionIds,
        reward: reward,
        isFinished: isFinished,
        activePlayers: activePlayers,
        stateJson: JSON.stringify(nextState),
      });
    } catch (err) {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
    }
  },

  Simulate: (call, callback) => {
    if (!requireRlMode(callback)) return;
    try {
      callback(null, simulateOnce(call.request));
    } catch (err) {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
    }
  },

  BatchSimulate: (call, callback) => {
    if (!requireRlMode(callback)) return;
    try {
      const items = (call.request.items ?? []).map((req) => simulateOnce(req));
      callback(null, { items });
    } catch (err) {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
    }
  },

  WaitForTurn: async (call) => {
    // 認証必須（RL_MODE 以外）。登録済みボットの席はそのボットのトークンでしか待ち受けできない。
    // 登録済みでない gRPC External の席は、認証済みなら誰でも待ち受けできる（流れる局面はボット視点でマスク済み）
    const auth = await authenticate(call);
    if (unauthenticatedStream(auth, call)) return;
    const { gameId, playerId } = call.request;
    const session = await ensureSession(gameId);
    if (!session) {
      call.emit("error", statusError(grpc.status.NOT_FOUND, "Game session not found"));
      return;
    }
    const denied = seatDeniedFor(session, playerId, auth);
    if (denied) {
      call.emit("error", statusError(grpc.status.PERMISSION_DENIED, denied));
      return;
    }
    streamManager.addBotStream(gameId, playerId, call);

    call.on("cancelled", () => {
      streamManager.removeBotStream(gameId, playerId);
    });

    // 既にボットの手番になっていれば（ボットが後から接続した / 再接続した）、その手番を改めて送る。
    // GrpcBotPlayer は手番が来た時点で 1 度しか通知しないので、これが無いと対局が止まったままになる
    try {
      const state = session.server.engine.getState();
      if (state.status !== "PLAYING" || !state.activePlayers?.includes(playerId)) return;
      // 局面はボット視点でマスクされる（他のプレイヤーへの配信と同じ条件）
      const turn = encodeBotTurn(session.type, session.server.engine, playerId);
      if (turn && turn.legalActionIds.length > 0) {
        // この WaitForTurn ストリームにだけ送る（ServeBot 側には手番が来た時点で届いている）
        call.write({
          stateTensor: turn.stateTensor,
          legalActionIds: turn.legalActionIds,
          stateJson: turn.stateJson,
        });
      }
    } catch (err) {
      console.error(`[gRPC] WaitForTurn: failed to resend the current turn for ${playerId}:`, err);
    }
  },

  SubmitTurn: async (call, callback) => {
    // 認証必須（RL_MODE 以外）。登録済みボットの席はそのボットのトークンでしか指せない（WaitForTurn と同じ）
    const auth = await authenticate(call);
    if (unauthenticated(auth, callback)) return;
    const { gameId, playerId, actionId } = call.request;
    const session = await ensureSession(gameId);
    if (!session)
      return callback({
        code: grpc.status.NOT_FOUND,
        message: "Game session not found",
      });
    const denied = seatDeniedFor(session, playerId, auth);
    if (denied) return callback({ code: grpc.status.PERMISSION_DENIED, message: denied });

    try {
      // 部屋を作ったときの版の定義・アダプタ（拡張機能を更新しても観測・行動 ID の形を変えない）
      const def = sessionDefinition(session);
      const adapter = def?.tensorAdapter ?? aiTensorRegistry.getAdapter(session.type);
      if (!def || !adapter)
        return callback({
          code: grpc.status.INTERNAL,
          message: "Ruleset or AI Tensor Adapter not found",
        });

      const aiPlayer = session.server.aiPlayers.get(playerId);
      if (!(aiPlayer instanceof GrpcBotPlayer)) {
        return callback({
          code: grpc.status.INVALID_ARGUMENT,
          message: "Player is not a GrpcBotPlayer or has no submitMove method",
        });
      }

      const state = session.server.engine.getState();
      const action = adapter.decodeAction(state, actionId, playerId);

      const success = aiPlayer.submitMove(action);
      if (success) {
        callback(null, { success: true, message: "Bot Move Submitted" });
      } else {
        callback(null, {
          success: false,
          message: "Bot is not waiting for a move",
        });
      }
    } catch (err) {
      callback({ code: grpc.status.INTERNAL, message: errorMessage(err) });
    }
  },

  ServeBot: async (call) => {
    // 登録済みボット専用（ボットトークンで認証）。1 本のストリームで、このボットが着席している全部屋の手番を受け取る。
    // ストリームが生きている間はオンライン扱い（部屋作成時に選べる）。切れたら猶予の後に着席中の部屋から離席させる
    const auth = await authenticate(call);
    if (unauthenticatedStream(auth, call)) return;
    if (!auth.botId) {
      call.emit(
        "error",
        statusError(grpc.status.PERMISSION_DENIED, "ServeBot requires a bot token (POST /bots)"),
      );
      return;
    }
    const botId = auth.botId;
    streamManager.addServeStream(botId, call);
    const stopPresence = await startBotPresence(botId);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      streamManager.removeServeStream(botId, call);
      stopPresence().catch((err) =>
        console.error(`[gRPC] ServeBot: failed to mark bot ${botId} offline:`, err),
      );
    };
    call.on("cancelled", cleanup);
    call.on("close", cleanup);
    call.on("error", cleanup);
    console.log(`[gRPC] ServeBot: bot ${botId} connected (${call.getPeer()})`);

    // 既に手番が来ている部屋があれば（ボットが後から接続した / 再接続した）改めて送る（WaitForTurn と同じ理由）
    try {
      for (const [gameId, playerIds] of await findBotSeats(botId)) {
        const session = await ensureSession(gameId);
        if (!session) continue;
        const state = session.server.engine.getState();
        if (state.status !== "PLAYING") continue;
        for (const playerId of playerIds) {
          if (!state.activePlayers?.includes(playerId)) continue;
          const turn = encodeBotTurn(session.type, session.server.engine, playerId);
          if (turn && turn.legalActionIds.length > 0) {
            call.write({ gameId, gameType: session.type, playerId, ...turn });
          }
        }
      }
    } catch (err) {
      console.error(`[gRPC] ServeBot: failed to resend pending turns for bot ${botId}:`, err);
    }
  },
};

export const startGrpcServer = (
  port: number | string,
): Promise<{ server: grpc.Server; port: number }> => {
  // keepalive: ServeBot のような長時間のストリームで、黙って消えたクライアントを検出して "cancelled" にする
  // （検出できないとオンライン印を延長し続けてしまう）
  const server = new grpc.Server({
    "grpc.keepalive_time_ms": 30_000,
    "grpc.keepalive_timeout_ms": 10_000,
  });
  server.addService(universal_game_engine.GameService.service, gameServiceHandlers);
  return new Promise((resolve, reject) => {
    server.bindAsync(
      `0.0.0.0:${port}`,
      grpc.ServerCredentials.createInsecure(),
      (err, boundPort) => {
        if (err) {
          console.error(`[gRPC] Failed to bind: ${err.message}`);
          return reject(err);
        }
        console.log(`🚀 gRPC Server running on port ${boundPort}`);
        resolve({ server, port: boundPort });
      },
    );
  });
};
