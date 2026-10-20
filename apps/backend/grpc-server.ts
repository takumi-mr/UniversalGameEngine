// apps/backend/grpc-server.ts
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import path from "path";
import { readFileSync } from "fs";
import { randomUUID } from "crypto";
import { extractBearerToken, verifyUserToken } from "@engine/backend/auth/token";
import { authenticateBotToken } from "@engine/backend/bots/service";
import {
  findBotSeats,
  startBotPresence,
  startEvaluatorPresence,
} from "@engine/backend/bots/presence";
import { submitBotEvaluation } from "@engine/backend/bots/evaluation";
import {
  createSession,
  ensureSession,
  normalizeGameType,
  sessionDefinition,
} from "@engine/backend/store/sessionStore";
import { isRoomMember } from "@engine/backend/store/roomAccess";
import { gameRegistry } from "@engine/extension-host";
import { aiTensorRegistry } from "@engine/extension-host";
// 組み込みテンソルアダプタ（reversi 等）を aiTensorRegistry に登録する
import "@engine/extension-host";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { GrpcBotPlayer } from "@engine/shared/ai/AIPlayer/GrpcBotPlayer";
import { encodeBotTurn } from "@engine/backend/ai/botFactory";
import { engineOptionsFor, sanitizeCreateOptions } from "@engine/backend/gameOptions";
import { createGameLimiter, isCreateOptionsWithinLimit } from "@engine/backend/rateLimiter";
import { deliverChat } from "@engine/backend/chat";
import type { ProtoGrpcType } from "@engine/shared/network/generated/game";
import type { GameServiceHandlers } from "@engine/shared/network/generated/universal_game_engine/GameService";
import type { CreateGameRequest__Output } from "@engine/shared/network/generated/universal_game_engine/CreateGameRequest";
import { getIoInstance, scheduleRoomCleanup } from "@engine/backend/socket/roomManager";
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
 */
interface Principal {
  userId: string;
  botId?: string;
}

/**
 * 認証はメタデータ（`authorization: Bearer <token>`）だけを見る（Unary / ストリームのどちらの call でも可）。
 * トークンなし・無効のどちらも null（UNAUTHENTICATED）。学習用の無認証の RPC は学習サーバー（apps/rl-server）にある
 */
const authenticate = async (call: { metadata: grpc.Metadata }): Promise<Principal | null> => {
  const metadata = call.metadata.get("authorization");
  if (metadata.length === 0) return null;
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
  "Bot tokens can only be used for ServeBot / WaitForTurn / SubmitTurn / SubmitEvaluation";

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
/** プライベートの部屋（store/roomAccess.ts）に、作成者でも着席したプレイヤーでもない人が来たとき */
const PRIVATE_ROOM_MESSAGE =
  "This room is private. Join it with the PIN from the app (gRPC has no PIN)";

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

    // 部屋の乱造を防ぐ（Socket.io の request-create-game と同じ制限）
    if (!createGameLimiter.tryAcquire(userId)) {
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
    // プライベートの部屋は作成者・着席しているプレイヤーだけ（gRPC には PIN を渡す口が無い）
    if (!isRoomMember(session.server.access, session.server.engine.getState(), userId))
      return callback({ code: grpc.status.PERMISSION_DENIED, message: PRIVATE_ROOM_MESSAGE });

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
    // 初回の状態を送信（別インスタンスで作られた対局でもストアから復元できる）
    const session = await ensureSession(gameId);
    // プライベートの部屋は作成者・着席しているプレイヤーだけが購読できる
    if (session && !isRoomMember(session.server.access, session.server.engine.getState(), userId)) {
      call.emit("error", statusError(grpc.status.PERMISSION_DENIED, PRIVATE_ROOM_MESSAGE));
      return;
    }
    streamManager.addStream(gameId, userId, call);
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

  WaitForTurn: async (call) => {
    // 認証必須。登録済みボットの席はそのボットのトークンでしか待ち受けできない。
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
    // 認証必須。登録済みボットの席はそのボットのトークンでしか指せない（WaitForTurn と同じ）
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
    // 評価の依頼（リプレイの解析）も受け付けるか。受け付けるボットだけが解析の評価器の選択肢に出る
    const acceptEvaluations = call.request.acceptEvaluations === true;
    streamManager.addServeStream(botId, call, { acceptEvaluations });
    const stopPresence = await startBotPresence(botId);
    const stopEvaluator = acceptEvaluations ? await startEvaluatorPresence(botId) : null;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      streamManager.removeServeStream(botId, call);
      stopPresence().catch((err) =>
        console.error(`[gRPC] ServeBot: failed to mark bot ${botId} offline:`, err),
      );
      stopEvaluator?.().catch((err) =>
        console.error(`[gRPC] ServeBot: failed to mark evaluator ${botId} offline:`, err),
      );
    };
    call.on("cancelled", cleanup);
    call.on("close", cleanup);
    call.on("error", cleanup);
    console.log(
      `[gRPC] ServeBot: bot ${botId} connected (${call.getPeer()})` +
        (acceptEvaluations ? " — accepts evaluations" : ""),
    );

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

  SubmitEvaluation: async (call, callback) => {
    // 評価の依頼（BotTurn.evaluation_id）への答え。ボットトークン専用で、依頼したボット以外の答えは捨てる
    const auth = await authenticate(call);
    if (unauthenticated(auth, callback)) return;
    if (!auth.botId) {
      return callback({
        code: grpc.status.PERMISSION_DENIED,
        message: "SubmitEvaluation requires a bot token (POST /bots)",
      });
    }
    const { evaluationId, actionIds, values, visits, error } = call.request;
    if (!evaluationId) {
      return callback({ code: grpc.status.INVALID_ARGUMENT, message: "evaluation_id is required" });
    }
    if (
      values.length !== actionIds.length ||
      (visits.length > 0 && visits.length !== actionIds.length)
    ) {
      return callback({
        code: grpc.status.INVALID_ARGUMENT,
        message: "action_ids, values and visits must have the same length",
      });
    }
    submitBotEvaluation({
      evaluationId,
      botId: auth.botId,
      actionIds,
      values,
      visits,
      ...(error ? { error } : {}),
    });
    callback(null, { success: true, message: "Evaluation received" });
  },
};

/** gRPC を TLS で待ち受けるときの証明書（PEM） */
export interface GrpcTls {
  cert: Buffer;
  key: Buffer;
}

/**
 * 環境変数 GRPC_TLS_CERT / GRPC_TLS_KEY（PEM のファイルのパス）から TLS の設定を読む。どちらも無ければ undefined（平文）。
 * 片方だけ・読めないなら例外（平文に落として起動しない）
 */
export function grpcTlsFromEnv(env: NodeJS.ProcessEnv = process.env): GrpcTls | undefined {
  const certPath = env.GRPC_TLS_CERT?.trim();
  const keyPath = env.GRPC_TLS_KEY?.trim();
  if (!certPath && !keyPath) return undefined;
  if (!certPath || !keyPath) {
    throw new Error("GRPC_TLS_CERT and GRPC_TLS_KEY must be set together");
  }
  return { cert: readFileSync(certPath), key: readFileSync(keyPath) };
}

const isLoopbackHost = (host: string) => ["127.0.0.1", "::1", "localhost"].includes(host);

/**
 * GameService を待ち受ける。tls があれば TLS、無ければ平文（トークンがそのまま流れる）。
 * 平文で外に向けて待ち受けるときは警告する（TLS を終端するプロキシ・暗号化された経路の後ろでだけ使う）
 */
export const startGrpcServer = (
  port: number | string,
  options: { host?: string; tls?: GrpcTls } = {},
): Promise<{ server: grpc.Server; port: number }> => {
  const host = options.host ?? "0.0.0.0";
  const credentials = options.tls
    ? grpc.ServerCredentials.createSsl(
        null,
        [{ cert_chain: options.tls.cert, private_key: options.tls.key }],
        false,
      )
    : grpc.ServerCredentials.createInsecure();
  if (!options.tls && !isLoopbackHost(host)) {
    console.warn(
      `[gRPC] listening on ${host} without TLS — tokens are sent in plain text. ` +
        "Set GRPC_TLS_CERT / GRPC_TLS_KEY, put it behind a TLS-terminating proxy, or set GRPC_HOST=127.0.0.1",
    );
  }
  // keepalive: ServeBot のような長時間のストリームで、黙って消えたクライアントを検出して "cancelled" にする
  // （検出できないとオンライン印を延長し続けてしまう）
  const server = new grpc.Server({
    "grpc.keepalive_time_ms": 30_000,
    "grpc.keepalive_timeout_ms": 10_000,
  });
  server.addService(universal_game_engine.GameService.service, gameServiceHandlers);
  return new Promise((resolve, reject) => {
    server.bindAsync(
      `${host.includes(":") ? `[${host}]` : host}:${port}`,
      credentials,
      (err, boundPort) => {
        if (err) {
          console.error(`[gRPC] Failed to bind: ${err.message}`);
          return reject(err);
        }
        console.log(`🚀 gRPC Server running on port ${boundPort}${options.tls ? " (TLS)" : ""}`);
        resolve({ server, port: boundPort });
      },
    );
  });
};
