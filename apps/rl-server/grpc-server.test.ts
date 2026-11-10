// apps/rl-server/grpc-server.test.ts
// 強化学習ループ（CreateGame → Reset → Step ... → is_finished）と木探索（Simulate）が gRPC TrainingService 経由で動くことを確認する
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "bun:test";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import path from "path";
import type { ProtoGrpcType } from "@engine/shared/network/generated/game";
import type { TrainingServiceClient } from "@engine/shared/network/generated/universal_game_engine/TrainingService";
import type { CreateGameRequest } from "@engine/shared/network/generated/universal_game_engine/CreateGameRequest";
import type { CreateGameResponse__Output } from "@engine/shared/network/generated/universal_game_engine/CreateGameResponse";
import type { ResetGameRequest } from "@engine/shared/network/generated/universal_game_engine/ResetGameRequest";
import type { ResetGameResponse__Output } from "@engine/shared/network/generated/universal_game_engine/ResetGameResponse";
import type { StepRequest } from "@engine/shared/network/generated/universal_game_engine/StepRequest";
import type { StepResponse__Output } from "@engine/shared/network/generated/universal_game_engine/StepResponse";
import type { SimulateRequest } from "@engine/shared/network/generated/universal_game_engine/SimulateRequest";
import type { SimulateResponse__Output } from "@engine/shared/network/generated/universal_game_engine/SimulateResponse";
import type { BatchSimulateRequest } from "@engine/shared/network/generated/universal_game_engine/BatchSimulateRequest";
import type { BatchSimulateResponse__Output } from "@engine/shared/network/generated/universal_game_engine/BatchSimulateResponse";
import type { CloseGameRequest } from "@engine/shared/network/generated/universal_game_engine/CloseGameRequest";
import type { CommonResponse__Output } from "@engine/shared/network/generated/universal_game_engine/CommonResponse";
import type { ReversiState } from "@engine/ext-reversi/rules/ReversiRuleset";
import type { ShogiState } from "@engine/ext-shogi/rules/ShogiRuleset";
import type { ChessState } from "@engine/ext-chess/rules/ChessRuleset";
import { PIECES } from "@engine/ext-chess/rules/ChessRuleset";
import { SHOGI_OBS_DIM } from "@engine/ext-shogi/ai/ShogiTensorAdapter";
import { CHESS_OBS_DIM } from "@engine/ext-chess/ai/ChessTensorAdapter";
import type { GoState } from "@engine/ext-go/rules/GoRuleset";
import { DEFAULT_KOMI } from "@engine/ext-go/rules/GoRuleset";
import { goObsDim, goPassAction } from "@engine/ext-go/ai/GoTensorAdapter";
import { startRlGrpcServer } from "@engine/rl-server/grpc-server";
import { clearEnvs, envCount, getEnv, sweepIdleEnvs } from "@engine/rl-server/envStore";
import { SimulationPool } from "@engine/rl-server/simPool";

const PROTO_PATH = path.resolve(__dirname, "../../packages/shared/network/game.proto");

// grpc の ServiceError は Metadata を含むため、expect().rejects でのマッチングは避けて code だけ取り出す
async function grpcErrorCode(p: Promise<unknown>): Promise<number | undefined> {
  try {
    await p;
    return undefined;
  } catch (err) {
    return (err as grpc.ServiceError).code;
  }
}

/** コールバック形式の Unary RPC を Promise にする */
function promisify<TReq, TRes>(
  rpc: (req: TReq, callback: grpc.requestCallback<TRes>) => grpc.ClientUnaryCall,
) {
  return (req: TReq) =>
    new Promise<TRes>((resolve, reject) => {
      rpc(req, (err, res) => (err ? reject(err) : resolve(res!)));
    });
}

/** 環境の今の局面（テストで局面を差し替えたり、Simulate が触れていないことを確かめたりする） */
const liveEngine = (gameId: string) => getEnv(gameId)!.engine;

describe("gRPC TrainingService", () => {
  let server: grpc.Server;
  let client: TrainingServiceClient;
  let createGame: (req: CreateGameRequest) => Promise<CreateGameResponse__Output>;
  let reset: (req: ResetGameRequest) => Promise<ResetGameResponse__Output>;
  let step: (req: StepRequest) => Promise<StepResponse__Output>;
  let simulate: (req: SimulateRequest) => Promise<SimulateResponse__Output>;
  let batchSimulate: (req: BatchSimulateRequest) => Promise<BatchSimulateResponse__Output>;
  let closeGame: (req: CloseGameRequest) => Promise<CommonResponse__Output>;
  let pool: SimulationPool;

  beforeAll(async () => {
    // BatchSimulate は本番と同じく Worker に分けて計算する（小さな Batch も分かれるよう minChunk を小さく）
    pool = await SimulationPool.start({ workers: 2, minChunk: 2, extensionsDir: "/nonexistent" });
    const started = await startRlGrpcServer(0, { pool });
    server = started.server;

    const pkgDef = protoLoader.loadSync(PROTO_PATH, {
      keepCase: false,
      longs: String,
      enums: String,
      defaults: true,
      oneofs: true,
    });
    const proto = grpc.loadPackageDefinition(pkgDef) as unknown as ProtoGrpcType;
    client = new proto.universal_game_engine.TrainingService(
      `127.0.0.1:${started.port}`,
      grpc.credentials.createInsecure(),
    );
    createGame = promisify(client.CreateGame.bind(client));
    reset = promisify(client.Reset.bind(client));
    step = promisify(client.Step.bind(client));
    simulate = promisify(client.Simulate.bind(client));
    batchSimulate = promisify(client.BatchSimulate.bind(client));
    closeGame = promisify(client.CloseGame.bind(client));
  });

  beforeEach(() => clearEnvs());

  afterAll(() => {
    client?.close();
    server?.forceShutdown();
    pool?.close();
  });

  it("Reset は全員を着席させ、初期観測と合法手を返すこと", async () => {
    const { gameId } = await createGame({ gameType: "reversi", optionsJson: "{}" });
    const res = await reset({ gameId, playerIds: ["black", "white"] });

    expect(res.activePlayers).toEqual(["black"]);
    expect(res.initialStateTensor.length).toBe(64);
    expect([...res.initialLegalActionIds].sort((a, b) => a - b)).toEqual([19, 26, 37, 44]);

    const state = liveEngine(gameId).getState();
    expect(state.status).toBe("PLAYING");
    expect(state.players).toEqual({ 1: "black", [-1]: "white" });
  });

  it("CreateGame は、アダプタが形を宣言していなければ行動の数 0・観測の形 空を返すこと", async () => {
    const res = await createGame({ gameType: "reversi" });
    expect(res.actionCount).toBe(0);
    expect(res.observationShape).toEqual([]);
  });

  it("playerIds 省略時は player_1, player_2 が自動生成されること", async () => {
    const { gameId } = await createGame({ gameType: "reversi" });
    const res = await reset({ gameId });
    expect(res.activePlayers).toEqual(["player_1"]);
  });

  it("テンソルアダプタ未登録のゲームは UNIMPLEMENTED、未知のゲームは NOT_FOUND を返すこと", async () => {
    expect(await grpcErrorCode(createGame({ gameType: "tictactoe" }))).toBe(
      grpc.status.UNIMPLEMENTED,
    );
    expect(await grpcErrorCode(createGame({ gameType: "nope" }))).toBe(grpc.status.NOT_FOUND);
    expect(envCount()).toBe(0);
  });

  it("不正な手は INVALID_ARGUMENT を返すこと", async () => {
    const { gameId } = await createGame({ gameType: "reversi" });
    await reset({ gameId });
    // 中央 (3,3)=27 は既に石があるので不正
    expect(await grpcErrorCode(step({ gameId, playerId: "player_1", actionId: 27 }))).toBe(
      grpc.status.INVALID_ARGUMENT,
    );
    // 手番でないプレイヤーも不正
    expect(await grpcErrorCode(step({ gameId, playerId: "player_2", actionId: 19 }))).toBe(
      grpc.status.INVALID_ARGUMENT,
    );
  });

  it("ランダム自己対戦で終局まで Step でき、観測は次の手番視点で返ること", async () => {
    const { gameId } = await createGame({ gameType: "reversi" });
    const obs = await reset({ gameId, playerIds: ["A", "B"] });
    let legal: number[] = obs.initialLegalActionIds;
    let active: string[] = obs.activePlayers;
    let finished = false;
    let steps = 0;
    let lastReward = 0;
    let lastMover = "";

    while (!finished) {
      expect(active.length).toBe(1);
      expect(legal.length).toBeGreaterThan(0);
      const mover = active[0]!;
      const actionId = legal[Math.floor(Math.random() * legal.length)]!;
      const res = await step({ gameId, playerId: mover, actionId });

      finished = res.isFinished;
      legal = res.legalActionIds;
      active = res.activePlayers;
      lastReward = res.reward;
      lastMover = mover;
      steps++;

      if (!finished) {
        // 次の手番の視点: 手番プレイヤーには必ず合法手がある（パスは reduce 内で処理済み）
        expect(res.legalActionIds.length).toBeGreaterThan(0);
        // 観測は自分視点なので、合法手の位置は必ず空マス
        for (const id of res.legalActionIds) expect(res.nextStateTensor[id]).toBe(0);
      }
      expect(steps).toBeLessThan(70);
    }

    expect(legal).toEqual([]);
    expect([1, -1, 0.5]).toContain(lastReward);
    const state = liveEngine(gameId).getState() as ReversiState;
    expect(state.status).toBe("FINISHED");
    // 最終報酬が最終手番プレイヤーの勝敗と一致すること
    const { 1: b, [-1]: w } = state.scores;
    const moverColor = state.players[1] === lastMover ? 1 : -1;
    const moverScore = moverColor === 1 ? b : w;
    const oppScore = moverColor === 1 ? w : b;
    const expected = moverScore > oppScore ? 1 : moverScore < oppScore ? -1 : 0.5;
    expect(lastReward).toBe(expected);
  });

  it("Reset を繰り返しても同じセッションで再学習できること", async () => {
    const { gameId } = await createGame({ gameType: "reversi" });
    const first = await reset({ gameId });
    await step({ gameId, playerId: "player_1", actionId: first.initialLegalActionIds[0] });
    const second = await reset({ gameId });
    expect(second.initialStateTensor).toEqual(first.initialStateTensor);
    expect(second.activePlayers).toEqual(["player_1"]);
  });
  it("Reset / Step は state_json を返し、Simulate の親局面として使えること", async () => {
    const { gameId } = await createGame({ gameType: "reversi" });
    const root = await reset({ gameId, playerIds: ["A", "B"] });
    expect(root.stateJson.length).toBeGreaterThan(0);
    expect(JSON.parse(root.stateJson).status).toBe("PLAYING");

    const res = await simulate({
      gameType: "reversi",
      stateJson: root.stateJson,
      playerId: "A",
      actionId: 19,
    });
    expect(res.error).toBe("");
    expect(res.isFinished).toBe(false);
    expect(res.activePlayers).toEqual(["B"]);
    expect(res.legalActionIds.length).toBeGreaterThan(0);
    expect(res.stateTensor.length).toBe(64);
    // (3,2) に黒が置かれ、次は白番視点なので -1 に見える
    expect(res.stateTensor[19]).toBe(-1);
    expect(JSON.parse(res.stateJson).board[2][3]).toBe(1);

    // Simulate はセッションの実局面を変更しない
    const live = liveEngine(gameId).getState() as ReversiState;
    expect(live.board[2][3]).toBe(0);
    expect(live.version).toBe(JSON.parse(root.stateJson).version);
  });

  it("Simulate は不正な手・未知のゲームを error フィールドで返すこと", async () => {
    const { gameId } = await createGame({ gameType: "reversi" });
    const root = await reset({ gameId, playerIds: ["A", "B"] });

    const bad = await simulate({
      gameType: "reversi",
      stateJson: root.stateJson,
      playerId: "A",
      actionId: 27,
    });
    expect(bad.error).toContain("Invalid action");
    const wrongTurn = await simulate({
      gameType: "reversi",
      stateJson: root.stateJson,
      playerId: "B",
      actionId: 19,
    });
    expect(wrongTurn.error).toContain("Invalid action");
    const unknown = await simulate({
      gameType: "nope",
      stateJson: root.stateJson,
      playerId: "A",
      actionId: 19,
    });
    expect(unknown.error).toContain("Unknown game type");
    const broken = await simulate({
      gameType: "reversi",
      stateJson: "{",
      playerId: "A",
      actionId: 19,
    });
    expect(broken.error).toContain("not valid JSON");
  });

  it("BatchSimulate は全ての合法手を独立に展開し、順序どおり返すこと", async () => {
    const { gameId } = await createGame({ gameType: "reversi" });
    const root = await reset({ gameId, playerIds: ["A", "B"] });
    const ids: number[] = [...root.initialLegalActionIds, 27]; // 末尾は不正な手
    const res = await batchSimulate({
      items: ids.map((actionId) => ({
        gameType: "reversi",
        stateJson: root.stateJson,
        playerId: "A",
        actionId,
      })),
    });
    expect(res.items.length).toBe(ids.length);
    for (let i = 0; i < ids.length - 1; i++) {
      const item = res.items[i]!;
      expect(item.error).toBe("");
      // 展開先の局面で、指した位置には黒がある
      const board = JSON.parse(item.stateJson).board;
      expect(board[Math.floor(ids[i]! / 8)][ids[i]! % 8]).toBe(1);
    }
    expect(res.items[ids.length - 1]!.error).toContain("Invalid action");
  });

  it("Simulate を連鎖させて終局まで到達でき、Step と同じ報酬規則であること", async () => {
    const { gameId } = await createGame({ gameType: "reversi" });
    const root = await reset({ gameId, playerIds: ["A", "B"] });
    let stateJson: string = root.stateJson;
    let legal: number[] = root.initialLegalActionIds;
    let active: string[] = root.activePlayers;
    let finished = false;
    let steps = 0;
    let lastReward = 0;
    while (!finished) {
      const res = await simulate({
        gameType: "reversi",
        stateJson,
        playerId: active[0]!,
        actionId: legal[Math.floor(Math.random() * legal.length)]!,
      });
      expect(res.error).toBe("");
      stateJson = res.stateJson;
      legal = res.legalActionIds;
      active = res.activePlayers;
      finished = res.isFinished;
      lastReward = res.reward;
      expect(++steps).toBeLessThan(70);
    }
    expect([1, -1, 0.5]).toContain(lastReward);
    expect(JSON.parse(stateJson).status).toBe("FINISHED");
  });
  it("将棋: Reset は 95 要素の観測と 30 の合法手を返し、Step / Simulate で指し進められること", async () => {
    const { gameId } = await createGame({ gameType: "shogi" });
    const res = await reset({ gameId, playerIds: ["sente", "gote"] });
    expect(res.activePlayers).toEqual(["sente"]);
    expect(res.initialStateTensor.length).toBe(SHOGI_OBS_DIM);
    expect(res.initialLegalActionIds.length).toBe(30);
    // 先手の玉は自分視点の (4,8)、後手の玉は (4,0)
    expect(res.initialStateTensor[8 * 9 + 4]).toBe(8);
    expect(res.initialStateTensor[4]).toBe(-8);

    // Step: 先手の 1 手目 → 後手視点の観測（盤面が回転して自分の玉が (4,8) に見える）
    const first = res.initialLegalActionIds[0];
    const stepped = await step({ gameId, playerId: "sente", actionId: first });
    expect(stepped.isFinished).toBe(false);
    expect(stepped.activePlayers).toEqual(["gote"]);
    expect(stepped.nextStateTensor[8 * 9 + 4]).toBe(8);
    expect(stepped.legalActionIds.length).toBeGreaterThan(0);
    const state = JSON.parse(stepped.stateJson) as ShogiState;
    expect(state.turn).toBe(-1);

    // Simulate: Step と同じ手を初期局面に適用すると同じ局面になる
    const sim = await simulate({
      gameType: "shogi",
      stateJson: res.stateJson,
      playerId: "sente",
      actionId: first,
    });
    expect(sim.error).toBe("");
    expect((JSON.parse(sim.stateJson) as ShogiState).board).toEqual(state.board);
    expect(sim.stateTensor).toEqual(stepped.nextStateTensor);
  });

  it("将棋: 詰ませる手を Simulate / Step すると is_finished と報酬 1 が返ること", async () => {
    // 先手: 玉 5九、銀 5三、持ち駒 金 / 後手: 玉 5一。5二に金を打てば頭金で詰み
    const I = (x: number, y: number) => y * 9 + x;
    const { gameId } = await createGame({ gameType: "shogi" });
    const res = await reset({ gameId, playerIds: ["sente", "gote"] });
    const state = JSON.parse(res.stateJson) as ShogiState;
    state.board = new Array(81).fill(0);
    state.board[I(4, 0)] = -8;
    state.board[I(4, 2)] = 4;
    state.board[I(4, 8)] = 8;
    state.hands = { 1: { 5: 1 }, "-1": {} };
    state.positionHistory = [];
    // 金打ち 5二: 移動先 (4,1) × 27 + (20 + 金の持ち駒スロット 4)
    const mate = I(4, 1) * 27 + 24;

    const sim = await simulate({
      gameType: "shogi",
      stateJson: JSON.stringify(state),
      playerId: "sente",
      actionId: mate,
    });
    expect(sim.error).toBe("");
    expect(sim.isFinished).toBe(true);
    expect(sim.reward).toBe(1);
    expect(sim.legalActionIds).toEqual([]);
    expect((JSON.parse(sim.stateJson) as ShogiState).status).toBe("FINISHED");

    // Step も同じ（セッションの局面を差し替えてから指す）
    liveEngine(gameId).loadState(state);
    const stepped = await step({ gameId, playerId: "sente", actionId: mate });
    expect(stepped.isFinished).toBe(true);
    expect(stepped.reward).toBe(1);
    expect(stepped.legalActionIds).toEqual([]);
  });

  it("チェス: Reset は 71 要素の観測と 20 の合法手を返し、Step / Simulate で指し進められること", async () => {
    const { gameId } = await createGame({ gameType: "chess" });
    const res = await reset({ gameId, playerIds: ["white", "black"] });
    expect(res.activePlayers).toEqual(["white"]);
    expect(res.initialStateTensor.length).toBe(CHESS_OBS_DIM);
    expect(res.initialLegalActionIds.length).toBe(20);
    // 白のキングは自分視点の (4,7)、黒のキングは (4,0)。キャスリング権 4 つ、アンパッサンなし
    expect(res.initialStateTensor[7 * 8 + 4]).toBe(PIECES.K);
    expect(res.initialStateTensor[4]).toBe(-PIECES.K);
    expect(res.initialStateTensor.slice(64)).toEqual([1, 1, 1, 1, -1, 0, 1]);

    // Step: 白の e2-e4（移動先 (4,4) = 36 × 28 + 上方向 0）→ 黒視点の観測（上下反転して自分のキングが (4,7) に見える）
    const e4 = 36 * 28;
    expect(res.initialLegalActionIds).toContain(e4);
    const stepped = await step({ gameId, playerId: "white", actionId: e4 });
    expect(stepped.isFinished).toBe(false);
    expect(stepped.activePlayers).toEqual(["black"]);
    expect(stepped.nextStateTensor[7 * 8 + 4]).toBe(PIECES.K);
    // 黒視点では白のポーンが e4 = (4,4) → 反転して (4,3) に見える。アンパッサン対象 e3 = (4,5) → 反転して (4,2)
    expect(stepped.nextStateTensor[3 * 8 + 4]).toBe(-PIECES.P);
    expect(stepped.nextStateTensor[68]).toBe(2 * 8 + 4);
    expect(stepped.legalActionIds.length).toBe(20);
    const state = JSON.parse(stepped.stateJson) as ChessState;
    expect(state.turn).toBe(-1);
    expect(state.board[36]).toBe(PIECES.P);

    // Simulate: Step と同じ手を初期局面に適用すると同じ局面になる
    const sim = await simulate({
      gameType: "chess",
      stateJson: res.stateJson,
      playerId: "white",
      actionId: e4,
    });
    expect(sim.error).toBe("");
    expect((JSON.parse(sim.stateJson) as ChessState).board).toEqual(state.board);
    expect(sim.stateTensor).toEqual(stepped.nextStateTensor);
  });

  it("チェス: チェックメイトの手を Simulate / Step すると is_finished と報酬 1 が返ること", async () => {
    // 白: K e1, R a1 / 黒: K e8, P d7 e7 f7。Ra1-a8 でバックランクメイト
    const I = (x: number, y: number) => y * 8 + x;
    const { gameId } = await createGame({ gameType: "chess" });
    const res = await reset({ gameId, playerIds: ["white", "black"] });
    const state = JSON.parse(res.stateJson) as ChessState;
    state.board = new Array(64).fill(0);
    state.board[I(4, 7)] = PIECES.K;
    state.board[I(0, 7)] = PIECES.R;
    state.board[I(4, 0)] = -PIECES.K;
    state.board[I(3, 1)] = -PIECES.P;
    state.board[I(4, 1)] = -PIECES.P;
    state.board[I(5, 1)] = -PIECES.P;
    state.castling = { wK: false, wQ: false, bK: false, bQ: false };
    state.positionHistory = [];
    // ルーク a8: 移動先 (0,0) × 28 + 上方向 0
    const mate = I(0, 0) * 28 + 0;

    const sim = await simulate({
      gameType: "chess",
      stateJson: JSON.stringify(state),
      playerId: "white",
      actionId: mate,
    });
    expect(sim.error).toBe("");
    expect(sim.isFinished).toBe(true);
    expect(sim.reward).toBe(1);
    expect(sim.legalActionIds).toEqual([]);
    expect((JSON.parse(sim.stateJson) as ChessState).status).toBe("FINISHED");

    // Step も同じ（セッションの局面を差し替えてから指す）
    liveEngine(gameId).loadState(state);
    const stepped = await step({ gameId, playerId: "white", actionId: mate });
    expect(stepped.isFinished).toBe(true);
    expect(stepped.reward).toBe(1);
    expect(stepped.legalActionIds).toEqual([]);
  });

  it("囲碁: Reset は 724 要素の観測と 362 の合法手（全点 + パス）を返し、Step / Simulate で打ち進められること", async () => {
    const { gameId } = await createGame({ gameType: "go" });
    const res = await reset({ gameId, playerIds: ["black", "white"] });
    expect(res.activePlayers).toEqual(["black"]);
    expect(res.initialStateTensor.length).toBe(goObsDim(19));
    expect(res.initialLegalActionIds.length).toBe(362);
    expect(res.initialLegalActionIds).toContain(goPassAction(19));
    // 空盤、パス 0、黒視点のコミは -6.5
    expect(res.initialStateTensor.slice(0, 722).every((v) => v === 0)).toBe(true);
    expect(res.initialStateTensor.slice(722)).toEqual([0, -DEFAULT_KOMI]);

    // Step: 黒が天元 (9,9) = 180 に打つ → 白視点の観測（相手の石は -1、直前の盤面は空、コミは +6.5）
    const tengen = 180;
    const stepped = await step({ gameId, playerId: "black", actionId: tengen });
    expect(stepped.isFinished).toBe(false);
    expect(stepped.activePlayers).toEqual(["white"]);
    expect(stepped.nextStateTensor[tengen]).toBe(-1);
    expect(stepped.nextStateTensor[361 + tengen]).toBe(0);
    expect(stepped.nextStateTensor.slice(722)).toEqual([0, DEFAULT_KOMI]);
    // 白は天元以外の 360 点 + パス
    expect(stepped.legalActionIds.length).toBe(361);
    expect(stepped.legalActionIds).not.toContain(tengen);
    const state = JSON.parse(stepped.stateJson) as GoState;
    expect(state.turn).toBe(-1);
    expect(state.board[tengen]).toBe(1);

    // Simulate: Step と同じ手を初期局面に適用すると同じ局面になる
    const sim = await simulate({
      gameType: "go",
      stateJson: res.stateJson,
      playerId: "black",
      actionId: tengen,
    });
    expect(sim.error).toBe("");
    expect((JSON.parse(sim.stateJson) as GoState).board).toEqual(state.board);
    expect(sim.stateTensor).toEqual(stepped.nextStateTensor);
  });

  it("囲碁: 2 連続パスで終局し、Simulate / Step が地の多い側に報酬 1 を返すこと", async () => {
    // 黒が天元に 1 子だけ置いた盤（黒 361 目 vs 白 コミ 6.5）。白番でパス → 黒がパスすると終局
    const { gameId } = await createGame({ gameType: "go" });
    const res = await reset({ gameId, playerIds: ["black", "white"] });
    const state = JSON.parse(res.stateJson) as GoState;
    state.board[180] = 1;
    state.turn = -1;
    state.activePlayers = ["white"];
    state.history = [state.board.join(",")];
    const pass = goPassAction(19);

    // Simulate: 白のパス（1 回目）は終局しない。観測（黒視点）のパス数は 1
    const first = await simulate({
      gameType: "go",
      stateJson: JSON.stringify(state),
      playerId: "white",
      actionId: pass,
    });
    expect(first.error).toBe("");
    expect(first.isFinished).toBe(false);
    expect(first.reward).toBe(0);
    expect(first.activePlayers).toEqual(["black"]);
    expect(first.stateTensor[722]).toBe(1);
    // 黒のパス（2 回目）で終局。黒の勝ちなので黒視点の報酬は 1
    const second = await simulate({
      gameType: "go",
      stateJson: first.stateJson,
      playerId: "black",
      actionId: pass,
    });
    expect(second.error).toBe("");
    expect(second.isFinished).toBe(true);
    expect(second.reward).toBe(1);
    expect(second.legalActionIds).toEqual([]);
    const finished = JSON.parse(second.stateJson) as GoState;
    expect(finished.status).toBe("FINISHED");
    expect(finished.scores).toEqual({ black: 361, white: DEFAULT_KOMI });

    // Step も同じ（セッションの局面を差し替えてから打つ）。白がパスして負けを確定させると白視点の報酬は -1
    const blackToMove: GoState = { ...state, turn: 1, activePlayers: ["black"] };
    liveEngine(gameId).loadState(blackToMove);
    const blackPass = await step({ gameId, playerId: "black", actionId: pass });
    expect(blackPass.isFinished).toBe(false);
    expect(blackPass.legalActionIds.length).toBe(361);
    const whitePass = await step({ gameId, playerId: "white", actionId: pass });
    expect(whitePass.isFinished).toBe(true);
    expect(whitePass.reward).toBe(-1);
    expect(whitePass.legalActionIds).toEqual([]);
  });

  it("CloseGame で環境を捨てると、Reset / Step は NOT_FOUND になること", async () => {
    const { gameId } = await createGame({ gameType: "reversi" });
    await reset({ gameId });
    expect((await closeGame({ gameId })).success).toBe(true);
    expect(envCount()).toBe(0);
    expect(await grpcErrorCode(reset({ gameId }))).toBe(grpc.status.NOT_FOUND);
    expect(await grpcErrorCode(step({ gameId, playerId: "player_1", actionId: 19 }))).toBe(
      grpc.status.NOT_FOUND,
    );
    // 無い環境を閉じても成功
    expect((await closeGame({ gameId })).success).toBe(true);
  });

  it("しばらく使われない環境は捨てられること", async () => {
    const idle = (await createGame({ gameType: "reversi" })).gameId;
    const busy = (await createGame({ gameType: "reversi" })).gameId;
    expect(sweepIdleEnvs(Date.now() + 500, 1000)).toBe(0);
    // busy だけ使い直してから、idle だけが期限切れになる時刻で掃除する
    await new Promise((r) => setTimeout(r, 20));
    await reset({ gameId: busy });
    expect(sweepIdleEnvs(Date.now() + 990, 1000)).toBe(1);
    expect(getEnv(idle)).toBeUndefined();
    expect(getEnv(busy)).toBeDefined();
  });

  it("CreateGame はゲームの設定（createOptions）を通し、知らないキーは捨てること", async () => {
    const { gameId } = await createGame({
      gameType: "go",
      optionsJson: JSON.stringify({ komi: 0.5, playersConfig: ["human"] }),
    });
    const res = await reset({ gameId });
    // 黒視点のコミは -komi
    expect(res.initialStateTensor.slice(goObsDim(19) - 2)).toEqual([0, -0.5]);
    expect(await grpcErrorCode(createGame({ gameType: "go", optionsJson: "{" }))).toBe(
      grpc.status.INVALID_ARGUMENT,
    );
  });

  it("Reset は局ごとに新しい乱数のシードで始めること", async () => {
    const { gameId } = await createGame({ gameType: "reversi" });
    const first = JSON.parse((await reset({ gameId })).stateJson) as ReversiState;
    await step({ gameId, playerId: "player_1", actionId: 19 });
    const second = JSON.parse((await reset({ gameId })).stateJson) as ReversiState;
    expect(second.version).toBe(first.version);
    expect(second.prngConfig?.serverSeedHash).toBeDefined();
    expect(second.prngConfig?.serverSeedHash).not.toBe(first.prngConfig?.serverSeedHash);
  });
});
