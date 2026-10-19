import { Server } from "socket.io";
import { receiveBotEvaluation } from "@engine/backend/bots/evaluation";
import { randomUUID } from "crypto";
import { isClusterMode } from "@engine/backend/config";
import { verifyUserTokenClaims } from "@engine/backend/auth/token";
import {
  sessions,
  createSession,
  withSession,
  ensureSession,
  dropLocalSession,
  onRemoteStateChanged,
  normalizeGameType,
  sessionDefinition,
  repo,
  type DispatchRejection,
} from "@engine/backend/store/sessionStore";
import { checkRoomEntry, createRoomAccess } from "@engine/backend/store/roomAccess";
import { computeHint } from "@engine/backend/help/hints";
import { gameRegistry } from "@engine/extension-host";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import {
  scheduleRoomCleanup,
  clearRoomCleanup,
  updatePresence,
} from "@engine/backend/socket/roomManager";
import { streamManager } from "@engine/backend/network/StreamManager";
import { setIoInstance, onClusterEvent } from "@engine/backend/network/io";
import { isBotType } from "@engine/backend/ai/botFactory";
import {
  engineOptionsFor,
  registeredBotIdOf,
  sanitizeCreateOptions,
  sanitizeJoinSeed,
} from "@engine/backend/gameOptions";
import { resolveBotForSeat } from "@engine/backend/bots/service";
import type { BotRecord } from "@engine/backend/bots/types";
import { createGameLimiter, isCreateOptionsWithinLimit } from "@engine/backend/rateLimiter";
import { deliverChat } from "@engine/backend/chat";
import { socketConnections } from "@engine/backend/observability/metrics";
import { userRoom } from "@engine/backend/asyncPlay/turnNotifier";
import {
  ensureGameType,
  isGameTypeCreatable,
  syncStoredBundles,
} from "@engine/backend/extensions/installedBundles";

/** join-game のペイロード。clientSeed は不正な形式でも無視するだけなので unknown で受ける */
interface JoinGameOptions {
  asSpectator?: boolean;
  clientSeed?: unknown;
  /** プライベートの部屋の PIN（作成者・着席済みのプレイヤーは要らない。store/roomAccess.ts） */
  pin?: unknown;
}

/** 他インスタンスからのクラスタイベントを購読する（Redis アダプタ使用時のみ届く） */
const setupClusterHandlers = () => {
  onClusterEvent("uge:state-changed", ({ gameId, action }) => onRemoteStateChanged(gameId, action));
  onClusterEvent("uge:session-deleted", ({ gameId }) => dropLocalSession(gameId));
  onClusterEvent("uge:bot-turn", (turn) => streamManager.notifyBotTurn(turn));
  onClusterEvent("uge:bot-evaluate", (req) => {
    streamManager.notifyBotEvaluation(req);
  });
  onClusterEvent("uge:bot-evaluation-result", (result) => {
    receiveBotEvaluation(result);
  });
  onClusterEvent("uge:extensions-changed", () => syncStoredBundles());
};

export const setupSocketIO = (io: Server) => {
  setIoInstance(io, { cluster: isClusterMode() });
  setupClusterHandlers();

  // Socket.IO ミドルウェア: JWTの検証を行う
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    console.log(
      `[Socket Middleware] Connection attempt. ID: ${socket.id}, Token present: ${!!token}`,
    );
    if (!token) {
      console.error(`[Socket Middleware] Authentication error: No token provided for ${socket.id}`);
      return next(new Error("Authentication error"));
    }

    const claims = typeof token === "string" ? verifyUserTokenClaims(token) : null;
    if (!claims) {
      console.error(`[Socket Middleware] Invalid token for ${socket.id}`);
      return next(new Error("Invalid token"));
    }
    socket.data.userId = claims.userId;
    socket.data.displayName = claims.displayName;
    console.log(
      `[Socket Middleware] Authentication SUCCESS for ${socket.id}, User: ${claims.userId}`,
    );
    next();
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId;
    console.log(`User connected: ${socket.id} (User ID: ${userId})`);
    socketConnections.inc();
    // ユーザーごとのルーム: 非同期対局の手番の通知（turn-notification）を対局画面の外でも受け取る
    socket.join(userRoom(userId));

    /**
     * 手を拒否したことを送った本人に知らせる。画面は scope / code から文言を選ぶ
     * （game: `games.<type>.rejections.<code>`、engine: `help.rejections.<code>`）。message は文言が無いときの英語
     */
    const emitRejected = (gameId: unknown, rejection: DispatchRejection, message: string) => {
      socket.emit("action-rejected", { gameId, ...rejection, message });
    };

    // 部屋の作成リクエスト
    socket.on("request-create-game", async (payload: unknown) => {
      // private はルールの設定ではなく部屋の入室の設定なので、options の外で受ける（sanitizeCreateOptions を通さない）
      const {
        type,
        options: rawOptions,
        private: isPrivate,
      } = payload && typeof payload === "object"
        ? (payload as { type?: unknown; options?: unknown; private?: unknown })
        : {};
      if (typeof type !== "string") {
        socket.emit("error-message", "Game type is required");
        return;
      }
      // 別のインスタンスでインストールされたばかりのゲームならストアに追いつく
      await ensureGameType(type.toLowerCase());
      const def = gameRegistry.getDefinition(type.toLowerCase());
      if (!def || !isGameTypeCreatable(def.type)) {
        console.error(`Unknown game type: ${type}`);
        socket.emit("error-message", `Unknown game type: ${type}`);
        return;
      }
      // 部屋の乱造を防ぐ（ユーザーごと・インスタンスローカルの緩い制限）
      if (!createGameLimiter.tryAcquire(userId)) {
        console.warn(`[Socket] request-create-game rate limited for user ${userId}`);
        socket.emit("error-message", "Too many rooms created. Please wait a moment.");
        return;
      }
      // 巨大な options を検疫に通す前に弾く
      if (
        !isCreateOptionsWithinLimit(
          rawOptions === undefined ? undefined : JSON.stringify(rawOptions),
        )
      ) {
        socket.emit("error-message", "Game options are too large");
        return;
      }

      try {
        console.log(`Creating game: ${type} for user ${userId}`);
        // 部屋 ID は推測できない UUID にする（短い乱数だと総当たりで他人の部屋を探せる）
        const gameId = randomUUID();
        const normalizedType = normalizeGameType(type);
        // クライアントの options は許可リストを通す（serverSeed や initialScores 等は捨てる）
        const options = sanitizeCreateOptions(normalizedType, rawOptions);

        // 登録済みボット（`bot:<id>`）は席に着かせる前に、存在・公開範囲・対応ゲーム・オンラインを確かめる
        const registeredBots = new Map<number, BotRecord>();
        const playersConfig = options.playersConfig as string[] | undefined;
        for (const [i, slotType] of (playersConfig ?? []).entries()) {
          const botId = registeredBotIdOf(slotType);
          if (!botId) continue;
          const resolved = await resolveBotForSeat(botId, userId, normalizedType);
          if ("error" in resolved) {
            console.warn(`[Socket] Bot ${botId} unavailable for ${userId}: ${resolved.error}`);
            socket.emit("error-message", `Bot is unavailable (${resolved.error})`);
            return;
          }
          registeredBots.set(i, resolved.bot);
        }

        // Provably Fair: 部屋作成者の seed だけでなく、着席した全員の seed を合成する
        // （join-game で各プレイヤーが提出した clientSeed を START 時に合成する）
        // Record<string, unknown> に型注釈することで、combineClientSeedOnStart が
        // オブジェクトリテラルの推論により必須プロパティ化されるのを避ける
        // 非同期対局の持ち時間（asyncTurnDays）はエンジンの turnClock になる
        const engineOptions: Record<string, unknown> = {
          ...engineOptionsFor(options),
          combineClientSeedOnStart: true,
        };
        const engine = new UniversalEngine(def.ruleset, engineOptions);
        const { server } = createSession(gameId, engine, normalizedType);
        // プライベートの部屋: PIN を作り、作成者にだけ返す（参加者は PIN で入る）
        if (isPrivate === true) server.access = createRoomAccess(userId);

        // プレイヤー構成に基づいてスロットを割り当てる
        const state = engine.getState();
        if (state.players) {
          const slotKeys = Object.keys(state.players);
          // playersConfig: スロットごとの種別配列 (例: ['human', 'random', 'minimax', 'bot:<uuid>'])

          const seatBot = (slotKey: string, slotType: string, idx: number) => {
            // 登録済みボットは gRPC ボットの席として着席させ、BotSpec.botId でオーナー確認できるようにする
            const registered = registeredBots.get(idx);
            const aiType = registered ? "grpc_bot" : slotType;
            if (!isBotType(aiType)) return;
            const botId = `bot_${idx}_` + Math.random().toString(36).substring(7);
            // 着席はエンジンの組み込み JOIN（history に記録される）
            engine.dispatch({ type: "JOIN", playerId: botId, slot: slotKey });
            const spec = registered
              ? { playerId: botId, aiType, name: registered.name, botId: registered.id }
              : { playerId: botId, aiType, name: `${aiType} ${idx}` };
            if (server.addBot(spec)) {
              console.log(`[AI] Spawned ${aiType} ${botId} in slot ${slotKey} for game ${gameId}`);
            }
          };

          if (playersConfig && playersConfig.length > 0) {
            // カスタム構成: 各スロットに個別のタイプを割り当てる
            for (let i = 0; i < Math.min(playersConfig.length, slotKeys.length); i++) {
              const slotType = playersConfig[i];
              if (slotType && slotType !== "human") seatBot(slotKeys[i] as string, slotType, i);
            }
          } else if (typeof options.addAi === "string") {
            // レガシー互換: 最初のスロットを人間用に残し、残りを同じAIで埋める
            for (let i = 1; i < slotKeys.length; i++) {
              seatBot(slotKeys[i] as string, options.addAi, i);
            }
          }

          // 全スロットが埋まっている（全員AIの場合等）なら即座に開始する
          const seated = Object.values(engine.getState().players || {}).filter(
            (p) => p !== null,
          ) as string[];
          if (seated.length >= slotKeys.length && seated.length >= def.minPlayers) {
            // START はエンジンの組み込みアクション。ルールセットが START を持てばその初期化（Speed, Mahjong 等）が走り、
            // 持たなければ status を PLAYING にして手番を設定する
            // サーバー発のアクションにも時刻を付ける（時刻駆動のルールセットが開始時刻を記録できるように）
            if (engine.dispatch({ type: "START", playerId: seated[0], timestamp: Date.now() })) {
              console.log(`[AI] All slots filled — game ${gameId} auto-started`);
            }
          }
        }

        // 他のインスタンスからも見えるように保存する（全員 AI なら配信をきっかけに AI が動き出す）
        await server.commit();

        // 作成した本人に ID を送り返す（プライベートの部屋なら PIN も）
        socket.emit("game-created", gameId, server.access ? { pin: server.access.pin } : undefined);
        console.log(`Game ${gameId} created via WebSocket by ${userId}`);

        // 誰もいない状態で作成されるため、すぐにクリーンアップ対象にする（参加しなければ5分後に消える）
        await scheduleRoomCleanup(gameId);
      } catch (error) {
        console.error(`Failed to create game ${type}:`, error);
        socket.emit("error-message", `Failed to create game: ${(error as Error).message || error}`);
      }
    });

    // ルーム（ゲーム）への参加
    socket.on("join-game", async (gameId: string, options?: JoinGameOptions) => {
      const asSpectator = options?.asSpectator ?? false;
      // Provably Fair: 着席する本人が提出した seed（不正な形式なら無視して貢献なし扱い）
      const clientSeed = sanitizeJoinSeed(options?.clientSeed);

      // プライベートの部屋は、作成者・着席済みのプレイヤー・PIN を知っている人だけが入れる（観戦も同じ）。
      // 判定はストアの最新の記録で行う（別のインスタンスで着席した人に PIN を求めないように）
      if (typeof gameId !== "string") return;
      const record = await repo.loadSession(gameId);
      const denial = record
        ? checkRoomEntry(
            record.access,
            record.state,
            userId,
            options?.pin,
            socket.handshake.address,
          )
        : undefined;
      if (denial) {
        socket.emit("join-denied", { gameId, code: denial });
        return;
      }

      await clearRoomCleanup(gameId);
      socket.join(gameId);

      // ★ ロックを取り、メモリになければストアから復元する（どのインスタンスでも同じ対局を扱える）
      const result = await withSession(gameId, async (session) => {
        const engine = session.server.engine;
        const state = engine.getState();

        // プレイヤーの自動割り当て（空いている席に座る）。
        // 着席・開始はエンジンの組み込み JOIN / START で行い、history に記録する（リプレイで再現可能にするため）
        if (state.players && !asSpectator) {
          const isAlreadyAssigned = Object.values(state.players).includes(userId);
          const joined =
            !isAlreadyAssigned && engine.dispatch({ type: "JOIN", playerId: userId, clientSeed });

          if (joined) {
            console.log(`User ${userId} joined game ${gameId}`);
            const current = engine.getState();
            const uniquePlayersCount = new Set(
              Object.values(current.players ?? {}).filter((p) => p !== null),
            ).size;
            const def = sessionDefinition(session);

            if (current.status === "WAITING" && def && uniquePlayersCount >= def.minPlayers) {
              const firstPlayerId = Object.values(current.players ?? {}).find((p) => p !== null)!;
              if (
                engine.dispatch({
                  type: "START",
                  playerId: firstPlayerId,
                  timestamp: Date.now(),
                })
              ) {
                console.log(`Game ${gameId} started (by ${firstPlayerId})`);
              }
            }
            await session.server.commit();
          }
        }
        return session;
      });

      if (!result) {
        socket.emit("error-message", "Game session not found");
        return;
      }

      const state = result.server.engine.getState();
      const players = state.players
        ? (Object.values(state.players).filter(Boolean) as string[])
        : [];

      // 参加した瞬間に現在の状態を送信
      console.log(`User ${userId} (socket: ${socket.id}) joined room ${gameId}`);
      const targetId = players.includes(userId) ? userId : "SPECTATOR";
      // 部屋のルールの版（拡張機能を更新した後も、作ったときの版の画面を出せるように）。state-update より先に送る
      socket.emit("room-info", {
        gameId,
        gameType: result.server.gameType,
        rulesVersion: result.server.rulesVersion,
        botPlayerIds: result.server.bots.map((b) => b.playerId),
        // プライベートの部屋の PIN（ここまで来た人は作成者・プレイヤー・PIN を知っている人。招待に使う）
        ...(result.server.access ? { private: true, pin: result.server.access.pin } : {}),
      });
      socket.emit("state-update", result.server.engine.getMaskedState(targetId));

      if (players.length > 0) {
        // 割り当てがあった場合、全員に通知 (マスク対応)
        result.server.broadcastLocal();

        // プレイヤーとして割り当てられているならプレイヤー専用ルームにも入る
        if (players.includes(userId)) {
          socket.join(`${gameId}:players`);
          console.log(`User ${userId} joined players-only room for ${gameId}`);
        }
      }
      await updatePresence(gameId);
    });

    // ルームからの退出
    socket.on("leave-game", async (gameId: string) => {
      console.log(`User ${userId} requested to leave game ${gameId}`);
      await withSession(gameId, async (session) => {
        // 離席はエンジンの組み込み LEAVE で行う（history に記録される）。
        // 開始前なら席が空き、対局中なら離脱した側の敗北（RESIGN / 強制終了）として扱われる
        if (
          session.server.engine.dispatch({ type: "LEAVE", playerId: userId, timestamp: Date.now() })
        ) {
          console.log(`User ${userId} left game ${gameId}`);
          await session.server.commit();
        }
      });
      socket.leave(gameId);
      socket.leave(`${gameId}:players`);
      await updatePresence(gameId);
    });

    // チャットメッセージの送信
    socket.on("send-chat", async ({ gameId, message, channel, recipientId }) => {
      if (typeof gameId !== "string") return;
      const session = await ensureSession(gameId);
      if (!session) return;
      // プライベートの部屋は、入室の判定を通って部屋に入った人だけが話せる
      if (session.server.access && !socket.rooms.has(gameId)) return;
      // 判定・配信範囲は gRPC SendChat と共通（chat.ts）
      await deliverChat(io, gameId, session, {
        userId,
        displayName: socket.data.displayName,
        message,
        channel,
        recipientId,
      });
    });

    // 着手アクションの受信
    socket.on("dispatch-action", async ({ gameId, action }) => {
      if (!action || typeof action !== "object" || typeof action.type !== "string") {
        emitRejected(gameId, { scope: "engine", code: "MALFORMED" }, "Invalid action");
        return;
      }
      const session = await ensureSession(gameId);
      if (!session) return;

      // 開始前に通すのはルールセット自身が扱う START / RESET だけ。
      // 組み込みの JOIN / START / TIMEOUT は dispatchAction では無効（着席は join-game で行う）
      const currentState = session.server.engine.getState();
      if (currentState.status !== "PLAYING" && action.type !== "RESET" && action.type !== "START") {
        console.warn(
          `[Blocked] Action ${action.type} for game ${gameId} blocked - status is ${currentState.status}`,
        );
        emitRejected(
          gameId,
          { scope: "engine", code: "NOT_PLAYING" },
          "Game is not in PLAYING status",
        );
        return;
      }

      // dispatchAction はロック → 最新化 → dispatch → 保存 → 配信 までを行う
      try {
        const result = await session.server.dispatchActionWithReason(socket.data.userId, action);
        if (!result.ok) emitRejected(gameId, result.rejection, "Invalid move or not your turn!");
      } catch (err) {
        // ロック待ちのタイムアウトやストア障害。クライアントには再試行を促す
        console.error(`[Socket] dispatch-action failed for game ${gameId}:`, err);
        socket.emit("error-message", "Failed to apply the action. Please retry.");
      }
    });

    // ヒント（おすすめの手）の要求。人間の相手がいない対局で、手番のプレイヤーだけ（help/hints.ts）
    socket.on("request-hint", async (payload: unknown) => {
      const gameId = (payload as { gameId?: unknown } | null)?.gameId;
      if (typeof gameId !== "string") return;
      const session = await ensureSession(gameId);
      if (!session) return;
      try {
        const result = await computeHint(session, userId);
        if (result.ok) {
          socket.emit("hint", { gameId, version: result.version, action: result.action });
        } else {
          socket.emit("hint-unavailable", { gameId, code: result.code });
        }
      } catch (err) {
        console.error(`[Socket] request-hint failed for game ${gameId}:`, err);
        socket.emit("hint-unavailable", { gameId, code: "NO_MOVE" });
      }
    });

    // フルデータの再同期リクエスト
    socket.on("request-full-state", async ({ gameId }) => {
      const session = await ensureSession(gameId);
      if (session) {
        console.log(`[Socket] User ${userId} requested full state for game ${gameId}`);
        session.server.broadcastLocal(socket.id);
      }
    });

    socket.on("disconnecting", () => {
      // 切断直前に所属していた全ルームを取得
      const rooms = Array.from(socket.rooms);

      socket.on("disconnect", () => {
        // 完全に切断（ルームから退出）した後に、各ルームの人数を更新する
        for (const room of rooms) {
          const session = sessions.get(room);
          if (session) {
            session.server.handleDisconnect(socket.id);
            updatePresence(room).catch((err) =>
              console.error(`[Presence] Failed to update presence for ${room}:`, err),
            );
          }
        }
      });
      console.log(`User disconnecting: ${socket.id} (User ID: ${userId})`);
    });

    socket.on("disconnect", () => {
      socketConnections.dec();
      console.log(`User disconnected: ${socket.id} (User ID: ${userId})`);
    });
  });
};
