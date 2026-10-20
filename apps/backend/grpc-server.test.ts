// apps/backend/grpc-server.test.ts
// ゲームサーバーの gRPC（GameService）: 認証・ボットの待ち受けと着手・チャット・部屋作成の制限。
// 学習用の環境 API（TrainingService）は学習サーバーにある（apps/rl-server/grpc-server.test.ts）
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "bun:test";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import path from "path";
import type { Server } from "socket.io";
import type { ProtoGrpcType } from "@engine/shared/network/generated/game";
import type { GameServiceClient } from "@engine/shared/network/generated/universal_game_engine/GameService";
import type { CreateGameRequest } from "@engine/shared/network/generated/universal_game_engine/CreateGameRequest";
import type { CreateGameResponse__Output } from "@engine/shared/network/generated/universal_game_engine/CreateGameResponse";
import type { WaitForTurnResponse__Output } from "@engine/shared/network/generated/universal_game_engine/WaitForTurnResponse";
import type { SubmitTurnRequest } from "@engine/shared/network/generated/universal_game_engine/SubmitTurnRequest";
import type { CommonResponse__Output } from "@engine/shared/network/generated/universal_game_engine/CommonResponse";
import type { ShogiState } from "@engine/ext-shogi/rules/ShogiRuleset";
import { ShogiRuleset } from "@engine/ext-shogi/rules/ShogiRuleset";
import { UniversalEngine, type InternalGameState } from "@engine/shared/UniversalEngine";
import { SHOGI_OBS_DIM } from "@engine/ext-shogi/ai/ShogiTensorAdapter";
import type { GameEvent__Output } from "@engine/shared/network/generated/universal_game_engine/GameEvent";
import type { ChatMessage } from "@engine/shared/network/generated/universal_game_engine/ChatMessage";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import jwt from "jsonwebtoken";
import type { BotTurn__Output } from "@engine/shared/network/generated/universal_game_engine/BotTurn";
import { grpcTlsFromEnv, startGrpcServer } from "@engine/backend/grpc-server";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { sessions, createSession } from "@engine/backend/store/sessionStore";
import { setIoInstance } from "@engine/backend/socket/roomManager";
import { createGameLimiter } from "@engine/backend/rateLimiter";
import {
  CREATE_GAME_RATE_LIMIT,
  CREATE_GAME_OPTIONS_MAX_BYTES,
  JWT_SECRET,
} from "@engine/backend/config";
import { registerBot } from "@engine/backend/bots/service";
import { botRepo } from "@engine/backend/bots/botStore";
import {
  BotEvaluationError,
  filterOnlineEvaluators,
  requestBotEvaluation,
} from "@engine/backend/bots/evaluation";
import { ReversiRuleset } from "@engine/ext-reversi/rules/ReversiRuleset";
import { ReversiTensorAdapter as ReversiTensor } from "@engine/ext-reversi/ai/ReversiTensorAdapter";
import type { SubmitEvaluationRequest } from "@engine/shared/network/generated/universal_game_engine/SubmitEvaluationRequest";
const PROTO_PATH = path.resolve(__dirname, "../../packages/shared/network/game.proto");

// Socket.IO は使わないので最小限のモックを注入する
const mockIo = {
  in: () => ({ fetchSockets: async () => [] }),
  local: { in: () => ({ fetchSockets: async () => [] }) },
  to: () => ({ emit: () => {} }),
} as unknown as Server;

// grpc の ServiceError は Metadata を含むため、expect().rejects でのマッチングは避けて code だけ取り出す
async function grpcErrorCode(p: Promise<unknown>): Promise<number | undefined> {
  try {
    await p;
    return undefined;
  } catch (err) {
    return (err as grpc.ServiceError).code;
  }
}

/** コールバック形式の Unary RPC を Promise にする（metadata を渡せば authorization 付きで呼ぶ） */
function promisify<TReq, TRes>(
  rpc: (
    req: TReq,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<TRes>,
  ) => grpc.ClientUnaryCall,
) {
  return (req: TReq, metadata: grpc.Metadata = new grpc.Metadata()) =>
    new Promise<TRes>((resolve, reject) => {
      rpc(req, metadata, (err, res) => (err ? reject(err) : resolve(res!)));
    });
}

/** ログイン済みユーザーとして呼ぶための metadata */
const authFor = (userId: string) => {
  const md = new grpc.Metadata();
  md.set("authorization", `Bearer ${jwt.sign({ userId }, JWT_SECRET)}`);
  return md;
};

describe("gRPC GameService", () => {
  let server: grpc.Server;
  let client: GameServiceClient;
  let createGame: (
    req: CreateGameRequest,
    metadata?: grpc.Metadata,
  ) => Promise<CreateGameResponse__Output>;
  let submitTurn: (
    req: SubmitTurnRequest,
    metadata?: grpc.Metadata,
  ) => Promise<CommonResponse__Output>;
  let submitEvaluation: (
    req: SubmitEvaluationRequest,
    metadata?: grpc.Metadata,
  ) => Promise<CommonResponse__Output>;

  beforeAll(async () => {
    setIoInstance(mockIo);
    sessions.clear();
    const started = await startGrpcServer(0);
    server = started.server;

    const pkgDef = protoLoader.loadSync(PROTO_PATH, {
      keepCase: false,
      longs: String,
      enums: String,
      defaults: true,
      oneofs: true,
    });
    const proto = grpc.loadPackageDefinition(pkgDef) as unknown as ProtoGrpcType;
    client = new proto.universal_game_engine.GameService(
      `localhost:${started.port}`,
      grpc.credentials.createInsecure(),
    );
    createGame = promisify(client.CreateGame.bind(client));
    submitTurn = promisify(client.SubmitTurn.bind(client));
    submitEvaluation = promisify(client.SubmitEvaluation.bind(client));
  });

  // 部屋作成のレート制限は 1 ユーザーあたりなので、テストごとに数え直す
  beforeEach(() => createGameLimiter.clear());

  afterAll(() => {
    client?.close();
    server?.forceShutdown();
  });

  it("将棋: gRPC ボットは WaitForTurn 接続時に手番を受け取り、SubmitTurn で指せること", async () => {
    // 人間（後手）+ gRPC ボット（先手）の対局をサーバー内で組み立てる（request-create-game と同じ手順）
    const gameId = "shogi_bot_room";
    const engine = new UniversalEngine(ShogiRuleset, {});
    const { server: gameServer } = createSession(gameId, engine, "shogi");
    engine.dispatch({ type: "JOIN", playerId: "bot_1", slot: "1" });
    gameServer.addBot({ playerId: "bot_1", aiType: "grpc_bot", name: "grpc_bot 1" });
    engine.dispatch({ type: "JOIN", playerId: "human", slot: "-1" });
    engine.dispatch({ type: "START", playerId: "human", timestamp: Date.now() });
    // commit で GrpcBotPlayer.computeNextMove が呼ばれ、ボットの手番が（まだ誰も聞いていない状態で）通知される
    await gameServer.commit();
    expect(engine.getState().activePlayers).toEqual(["bot_1"]);

    // ボットが後から接続しても、現在の手番が改めて届く
    // 登録済みボットでない gRPC External の席は、ログイン済みなら誰でも待ち受けできる
    const stream = client.WaitForTurn({ gameId, playerId: "bot_1" }, authFor("operator"));
    // 最後に cancel() するとクライアント側で CANCELLED が error として流れるので握りつぶす
    stream.on("error", () => {});
    const turns: WaitForTurnResponse__Output[] = [];
    const nextTurn = () =>
      new Promise<WaitForTurnResponse__Output>((resolve) => {
        stream.once("data", (t: WaitForTurnResponse__Output) => {
          turns.push(t);
          resolve(t);
        });
      });
    const turn1 = await nextTurn();
    expect(turn1.stateTensor.length).toBe(SHOGI_OBS_DIM);
    expect(turn1.legalActionIds.length).toBe(30);
    const turn1State = JSON.parse(turn1.stateJson) as ShogiState;
    expect(turn1State.turn).toBe(1);
    // ボットへ流す局面はボット視点でマスク済み（サーバーシードは他のプレイヤーと同様に含まれない）
    expect((engine.getState() as InternalGameState).prngSecret).toBeDefined();
    expect("prngSecret" in turn1State).toBe(false);

    // ボットの着手 → 人間の手番になる
    const submitted = await submitTurn(
      { gameId, playerId: "bot_1", actionId: turn1.legalActionIds[0] },
      authFor("operator"),
    );
    expect(submitted.success).toBe(true);
    // dispatchAction は非同期（ロック → 保存）なので、状態が進むまで待つ
    for (let i = 0; i < 50 && engine.getState().turn !== -1; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(engine.getState().turn).toBe(-1);
    expect(engine.getState().activePlayers).toEqual(["human"]);

    // 人間が指すと、ボットへ次の手番が届く
    const pending = nextTurn();
    const humanMove = ShogiRuleset.getLegalActions(engine.getState() as ShogiState, "human")[0];
    expect(await gameServer.dispatchAction("human", humanMove)).toBe(true);
    const turn2 = await pending;
    expect((JSON.parse(turn2.stateJson) as ShogiState).turn).toBe(1);
    expect("prngSecret" in JSON.parse(turn2.stateJson)).toBe(false);
    expect(turn2.legalActionIds.length).toBeGreaterThan(0);

    expect(turns.length).toBe(2);
    stream.cancel();
  });

  it("登録済みボット: ServeBot はボットトークンで手番を受け取り、その席は他のトークンでは操作できないこと", async () => {
    const { bot, token: botToken } = await registerBot("alice", {
      name: "Shogi-kun",
      gameTypes: ["shogi"],
    });
    const botMd = new grpc.Metadata();
    botMd.set("authorization", `Bearer ${botToken}`);
    const streamError = (stream: grpc.ClientReadableStream<unknown>) =>
      new Promise<number | undefined>((resolve) => {
        stream.on("error", (err) => resolve((err as grpc.ServiceError).code));
        stream.on("end", () => resolve(undefined));
      });

    // ボットトークンはユーザー用 RPC に使えない。ServeBot はボットトークンでしか開けない
    expect(await grpcErrorCode(createGame({ gameType: "reversi" }, botMd))).toBe(
      grpc.status.PERMISSION_DENIED,
    );
    expect(await streamError(client.ServeBot({}, authFor("alice")))).toBe(
      grpc.status.PERMISSION_DENIED,
    );

    // 人間（後手）+ 登録済みボット（先手）の部屋（request-create-game の bot:<id> と同じ形）
    const gameId = "registered_bot_room";
    const engine = new UniversalEngine(ShogiRuleset, {});
    const { server: gameServer } = createSession(gameId, engine, "shogi");
    engine.dispatch({ type: "JOIN", playerId: "bot_1", slot: "1" });
    gameServer.addBot({ playerId: "bot_1", aiType: "grpc_bot", name: bot.name, botId: bot.id });
    engine.dispatch({ type: "JOIN", playerId: "human", slot: "-1" });
    engine.dispatch({ type: "START", playerId: "human", timestamp: Date.now() });
    await gameServer.commit();

    // 登録済みボットの席は、ユーザーのトークン（所有者本人でも）では待ち受け・着手できない
    expect(
      await streamError(client.WaitForTurn({ gameId, playerId: "bot_1" }, authFor("alice"))),
    ).toBe(grpc.status.PERMISSION_DENIED);
    expect(
      await grpcErrorCode(submitTurn({ gameId, playerId: "bot_1", actionId: 0 }, authFor("alice"))),
    ).toBe(grpc.status.PERMISSION_DENIED);
    // 存在しない部屋の WaitForTurn は NOT_FOUND
    expect(
      await streamError(client.WaitForTurn({ gameId: "nope", playerId: "bot_1" }, botMd)),
    ).toBe(grpc.status.NOT_FOUND);

    // ServeBot: 接続するとオンラインになり、既に来ている手番が部屋 ID 付きで届く
    expect((await botRepo.filterOnline([bot.id])).has(bot.id)).toBe(false);
    const serve = client.ServeBot({}, botMd);
    serve.on("error", () => {});
    const turns: BotTurn__Output[] = [];
    const nextTurn = () =>
      new Promise<BotTurn__Output>((resolve) => {
        serve.once("data", (t: BotTurn__Output) => {
          turns.push(t);
          resolve(t);
        });
      });
    const turn1 = await nextTurn();
    expect(turn1).toMatchObject({ gameId, gameType: "shogi", playerId: "bot_1" });
    expect(turn1.legalActionIds.length).toBe(30);
    expect("prngSecret" in JSON.parse(turn1.stateJson)).toBe(false);
    expect((await botRepo.filterOnline([bot.id])).has(bot.id)).toBe(true);

    // ボットトークンで指せる
    const submitted = await submitTurn(
      { gameId, playerId: "bot_1", actionId: turn1.legalActionIds[0] },
      botMd,
    );
    expect(submitted.success).toBe(true);
    for (let i = 0; i < 50 && engine.getState().turn !== -1; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(engine.getState().activePlayers).toEqual(["human"]);

    // 人間が指すと ServeBot ストリームに次の手番が届く
    const pending = nextTurn();
    const humanMove = ShogiRuleset.getLegalActions(engine.getState() as ShogiState, "human")[0];
    expect(await gameServer.dispatchAction("human", humanMove)).toBe(true);
    const turn2 = await pending;
    expect(turn2.gameId).toBe(gameId);
    expect(turn2.legalActionIds.length).toBeGreaterThan(0);
    expect(turns.length).toBe(2);

    // ストリームを閉じるとオフラインになり、離席が予約される（猶予後に回収される。presence.test.ts 参照）
    serve.cancel();
    for (let i = 0; i < 50 && (await botRepo.filterOnline([bot.id])).has(bot.id); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect((await botRepo.filterOnline([bot.id])).has(bot.id)).toBe(false);
    expect(await botRepo.claimDueOfflineForfeits(Date.now() + 10 * 60 * 1000)).toEqual([bot.id]);
  });

  it("登録済みボット: 評価を受け付ける ServeBot に局面の評価を依頼し、SubmitEvaluation の答えを手ごとの評価にすること", async () => {
    const { bot, token } = await registerBot("alice", { name: "Eval-kun", gameTypes: ["reversi"] });
    const { bot: other, token: otherToken } = await registerBot("bob", {
      name: "Plain",
      gameTypes: ["reversi"],
    });
    const mdOf = (t: string) => {
      const md = new grpc.Metadata();
      md.set("authorization", `Bearer ${t}`);
      return md;
    };

    // 評価を受け付けるストリームだけが評価器としてオンラインになる
    const serve = client.ServeBot({ acceptEvaluations: true }, mdOf(token));
    serve.on("error", () => {});
    const plain = client.ServeBot({}, mdOf(otherToken));
    plain.on("error", () => {});
    const plainTurns: BotTurn__Output[] = [];
    plain.on("data", (t: BotTurn__Output) => plainTurns.push(t));
    for (let i = 0; i < 50 && !(await filterOnlineEvaluators([bot.id])).has(bot.id); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect([...(await filterOnlineEvaluators([bot.id, other.id]))]).toEqual([bot.id]);

    // 開始直後のリバーシ（黒 = p1 の手番、合法手 4 つ）
    const engine = new UniversalEngine(ReversiRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "p1" });
    engine.dispatch({ type: "JOIN", playerId: "p2" });
    engine.dispatch({ type: "START", playerId: "p1" });
    const state = engine.getState();
    const evaluating = requestBotEvaluation({
      botId: bot.id,
      gameType: "reversi",
      playerId: "p1",
      state,
      maskedState: engine.getMaskedState("p1"),
    });
    const request = await new Promise<BotTurn__Output>((resolve) =>
      serve.once("data", (t: BotTurn__Output) => resolve(t)),
    );
    expect(request).toMatchObject({ gameId: "", gameType: "reversi", playerId: "p1" });
    expect(request.evaluationId).not.toBe("");
    expect(request.legalActionIds.length).toBe(4);
    expect("prngSecret" in JSON.parse(request.stateJson)).toBe(false);

    // ユーザーのトークン・長さの合わない答えは受け付けない。別のボットの答えは捨てる
    const [first, second] = request.legalActionIds;
    const answer = {
      evaluationId: request.evaluationId,
      actionIds: [first!, second!, 9999],
      values: [0.8, 1.7, 0.5],
      visits: [30, 10, 5],
    };
    expect(await grpcErrorCode(submitEvaluation(answer, authFor("alice")))).toBe(
      grpc.status.PERMISSION_DENIED,
    );
    expect(await grpcErrorCode(submitEvaluation({ ...answer, values: [0.1] }, mdOf(token)))).toBe(
      grpc.status.INVALID_ARGUMENT,
    );
    expect(
      (await submitEvaluation({ ...answer, values: [0, 0, 0] }, mdOf(otherToken))).success,
    ).toBe(true);
    expect((await submitEvaluation(answer, mdOf(token))).success).toBe(true);

    const moves = await evaluating;
    expect(moves.length).toBe(4);
    const byKey = (id: number) => {
      const action = adapterAction(id);
      return moves.find((m) => JSON.stringify(m.action) === JSON.stringify(action))!;
    };
    const adapterAction = (id: number) =>
      ReversiTensor.decodeAction(state as never, id, "p1") as unknown as Record<string, unknown>;
    // 値は 0..1 に収め、合法手でない ID は捨て、答えの無い手は visits 0
    expect(byKey(first!).value).toBeCloseTo(0.8);
    expect(byKey(first!).visits).toBe(30);
    expect(byKey(second!)).toMatchObject({ value: 1, visits: 10 });
    expect(moves.filter((m) => m.visits === 0).length).toBe(2);
    // 評価を受け付けないストリームには依頼が届かない
    expect(plainTurns).toEqual([]);

    // ボットのエラー・時間切れは BotEvaluationError
    const failing = requestBotEvaluation({
      botId: bot.id,
      gameType: "reversi",
      playerId: "p1",
      state,
      maskedState: engine.getMaskedState("p1"),
    }).catch((e: BotEvaluationError) => e.code);
    const req2 = await new Promise<BotTurn__Output>((resolve) =>
      serve.once("data", (t: BotTurn__Output) => resolve(t)),
    );
    await submitEvaluation(
      { evaluationId: req2.evaluationId, actionIds: [], values: [], error: "no simulator" },
      mdOf(token),
    );
    expect(await failing).toBe("BOT_ERROR");
    const timeout = await requestBotEvaluation({
      botId: other.id,
      gameType: "reversi",
      playerId: "p1",
      state,
      maskedState: engine.getMaskedState("p1"),
      timeoutMs: 100,
    }).catch((e: BotEvaluationError) => e.code);
    expect(timeout).toBe("TIMEOUT");

    serve.cancel();
    plain.cancel();
    for (let i = 0; i < 50 && (await filterOnlineEvaluators([bot.id])).has(bot.id); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect((await filterOnlineEvaluators([bot.id])).has(bot.id)).toBe(false);
  });

  it("gRPC はトークンなし・無効なトークンを UNAUTHENTICATED で拒否すること", async () => {
    const { gameId } = await createGame({ gameType: "shogi" }, authFor("alice"));
    const bad = new grpc.Metadata();
    bad.set("authorization", "Bearer not-a-token");
    const expired = new grpc.Metadata();
    expired.set(
      "authorization",
      `Bearer ${jwt.sign({ userId: "alice" }, JWT_SECRET, { expiresIn: -1 })}`,
    );
    const streamError = (stream: grpc.ClientReadableStream<unknown>) =>
      new Promise<number | undefined>((resolve) => {
        stream.on("error", (err) => resolve((err as grpc.ServiceError).code));
        stream.on("end", () => resolve(undefined));
      });
    for (const md of [new grpc.Metadata(), bad, expired]) {
      expect(await grpcErrorCode(createGame({ gameType: "reversi" }, md))).toBe(
        grpc.status.UNAUTHENTICATED,
      );
      expect(await grpcErrorCode(submitTurn({ gameId, playerId: "bot_1", actionId: 0 }, md))).toBe(
        grpc.status.UNAUTHENTICATED,
      );
      expect(await streamError(client.WaitForTurn({ gameId, playerId: "bot_1" }, md))).toBe(
        grpc.status.UNAUTHENTICATED,
      );
      expect(await streamError(client.StreamEvents({ gameId }, md))).toBe(
        grpc.status.UNAUTHENTICATED,
      );
    }
    // 有効なトークンなら認証は通る（席にボットがいないので INVALID_ARGUMENT。UNAUTHENTICATED ではない）
    expect(
      await grpcErrorCode(
        submitTurn({ gameId, playerId: "nobody", actionId: 0 }, authFor("alice")),
      ),
    ).toBe(grpc.status.INVALID_ARGUMENT);
  });

  it("SendChat の private はプレイヤーだけが送れ、プレイヤーのストリームにしか届かないこと", async () => {
    const gameId = "chat_room";
    const engine = new UniversalEngine(TicTacToeRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "p1" });
    engine.dispatch({ type: "JOIN", playerId: "p2" });
    engine.dispatch({ type: "START", playerId: "p1" });
    createSession(gameId, engine, "tictactoe");

    const sendChat = (userId: string, req: ChatMessage) =>
      new Promise<CommonResponse__Output>((resolve, reject) => {
        client.SendChat(req, authFor(userId), (err, res) => (err ? reject(err) : resolve(res!)));
      });
    const subscribe = (userId: string) => {
      const stream = client.StreamEvents({ gameId }, authFor(userId));
      stream.on("error", () => {});
      const chats: string[] = [];
      stream.on("data", (ev: GameEvent__Output) => {
        if (ev.chatMessage) chats.push(`${ev.chatMessage.userId}:${ev.chatMessage.message}`);
      });
      return { stream, chats };
    };
    const p1 = subscribe("p1");
    const spectator = subscribe("spec");
    // 購読が登録され、初回の状態が届くまで待つ
    await new Promise((r) => setTimeout(r, 100));

    // 観戦者の private は拒否される
    const denied = await sendChat("spec", { gameId, message: "psst", channel: "private" });
    expect(denied.success).toBe(false);
    // プレイヤーの private はプレイヤーにだけ届く
    const ok = await sendChat("p1", { gameId, message: "secret", channel: "private" });
    expect(ok.success).toBe(true);
    // public は全員に届く
    expect((await sendChat("spec", { gameId, message: "hi", channel: "public" })).success).toBe(
      true,
    );
    // 不明な部屋は NOT_FOUND
    expect(
      await grpcErrorCode(sendChat("p1", { gameId: "nope", message: "x", channel: "public" })),
    ).toBe(grpc.status.NOT_FOUND);

    await new Promise((r) => setTimeout(r, 100));
    expect(p1.chats).toEqual(["p1:secret", "spec:hi"]);
    expect(spectator.chats).toEqual(["spec:hi"]);
    p1.stream.cancel();
    spectator.stream.cancel();
  });

  it("CreateGame は推測できない UUID の game_id を返すこと", async () => {
    const { gameId } = await createGame({ gameType: "reversi" }, authFor("alice"));
    expect(gameId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("CreateGame は巨大な options_json を INVALID_ARGUMENT で拒否すること", async () => {
    const huge = JSON.stringify({ clientSeed: "x".repeat(CREATE_GAME_OPTIONS_MAX_BYTES + 1) });
    expect(
      await grpcErrorCode(createGame({ gameType: "reversi", optionsJson: huge }, authFor("alice"))),
    ).toBe(grpc.status.INVALID_ARGUMENT);
  });

  it("CreateGame は 1 ユーザーあたりのレート制限を受けること", async () => {
    for (let i = 0; i < CREATE_GAME_RATE_LIMIT; i++) {
      expect((await createGame({ gameType: "reversi" }, authFor("alice"))).gameId).toBeTruthy();
    }
    expect(await grpcErrorCode(createGame({ gameType: "reversi" }, authFor("alice")))).toBe(
      grpc.status.RESOURCE_EXHAUSTED,
    );
  });
});

describe("GameService over TLS（GRPC_TLS_CERT / GRPC_TLS_KEY）", () => {
  let dir: string;
  let certPath: string;
  let keyPath: string;

  beforeAll(() => {
    // localhost / 127.0.0.1 の自己署名の証明書を作る
    dir = mkdtempSync(path.join(tmpdir(), "uge-grpc-tls-"));
    certPath = path.join(dir, "cert.pem");
    keyPath = path.join(dir, "key.pem");
    const proc = Bun.spawnSync([
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout",
      keyPath,
      "-out",
      certPath,
    ]);
    if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("証明書と鍵は両方そろえる（片方だけなら平文に落とさず例外）", () => {
    expect(grpcTlsFromEnv({})).toBeUndefined();
    expect(() => grpcTlsFromEnv({ GRPC_TLS_CERT: certPath })).toThrow(/together/);
    expect(() => grpcTlsFromEnv({ GRPC_TLS_KEY: keyPath })).toThrow(/together/);
    expect(grpcTlsFromEnv({ GRPC_TLS_CERT: certPath, GRPC_TLS_KEY: keyPath })).toEqual({
      cert: expect.any(Buffer),
      key: expect.any(Buffer),
    });
  });

  it("TLS で待ち受け、TLS のクライアントは繋がり、平文のクライアントは繋がらない", async () => {
    const tls = grpcTlsFromEnv({ GRPC_TLS_CERT: certPath, GRPC_TLS_KEY: keyPath })!;
    const started = await startGrpcServer(0, { host: "127.0.0.1", tls });
    const proto = grpc.loadPackageDefinition(
      protoLoader.loadSync(PROTO_PATH, { keepCase: false, defaults: true, oneofs: true }),
    ) as unknown as ProtoGrpcType;
    const secure = new proto.universal_game_engine.GameService(
      `localhost:${started.port}`,
      grpc.credentials.createSsl(tls.cert),
    );
    const plain = new proto.universal_game_engine.GameService(
      `localhost:${started.port}`,
      grpc.credentials.createInsecure(),
    );
    try {
      // TLS で繋がり、認証まで届く（トークンなしなので UNAUTHENTICATED）
      const secureCreate = promisify<CreateGameRequest, CreateGameResponse__Output>(
        secure.CreateGame.bind(secure),
      );
      expect(await grpcErrorCode(secureCreate({ gameType: "reversi" }))).toBe(
        grpc.status.UNAUTHENTICATED,
      );
      createGameLimiter.clear();
      expect((await secureCreate({ gameType: "reversi" }, authFor("alice"))).gameId).toBeTruthy();

      expect(
        await grpcErrorCode(
          new Promise((resolve, reject) =>
            plain.CreateGame(
              { gameType: "reversi" },
              new grpc.Metadata(),
              { deadline: Date.now() + 2000 },
              (err, res) => (err ? reject(err) : resolve(res)),
            ),
          ),
        ),
      ).toBe(grpc.status.UNAVAILABLE);
    } finally {
      secure.close();
      plain.close();
      started.server.forceShutdown();
    }
  });
});
