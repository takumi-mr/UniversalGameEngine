// apps/rl-server/stateHandles.test.ts
// 局面の番号（RegisterStates / SimulateHandles / GetStates / ReleaseStates）: 局面の JSON を渡す Simulate と同じ結果になること、
// 番号を使い回さず、捨てた・失われた局面は STATE_NOT_FOUND になること
import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import * as grpc from "@grpc/grpc-js";
import type { ProtoGrpcType } from "@engine/shared/network/generated/game";
import type { TrainingServiceClient } from "@engine/shared/network/generated/universal_game_engine/TrainingService";
import type { SimulateResponse__Output } from "@engine/shared/network/generated/universal_game_engine/SimulateResponse";
import type { HandleSimulateResponse__Output } from "@engine/shared/network/generated/universal_game_engine/HandleSimulateResponse";
import { RlEnvironment } from "@engine/shared/rl/RlEnvironment";
import { lookupGame } from "@engine/rl-server/simulate";
import { packageDefinition } from "@engine/rl-server/wire";
import { startRlGrpcServer } from "@engine/rl-server/grpc-server";
import { SimulationPool } from "@engine/rl-server/simPool";
import {
  MAIN_THREAD_OWNER,
  STATE_NOT_FOUND,
  StateStore,
  encodeHandle,
  handleOwner,
} from "@engine/rl-server/stateStore";

function shogiRoot() {
  const found = lookupGame("shogi");
  if (!found.ok) throw new Error(found.error);
  return new RlEnvironment(found.game).reset(["sente", "gote"]);
}

describe("StateStore", () => {
  it("覚えた局面から 1 手ずつ進められ、子の局面も同じグループに覚えること", () => {
    const root = shogiRoot();
    const store = new StateStore(3, 7);
    const [h] = store.register("g1", "shogi", [root.stateJson]);
    expect(h).toBeGreaterThan(0);
    expect(handleOwner(h!)).toBe(3);
    const [res] = store.simulate([
      { handle: h!, playerId: "sente", actionId: root.legalActionIds[0]! },
    ]);
    expect(res!.error).toBe("");
    expect(res!.handle).toBeGreaterThan(h!);
    expect(res!.activePlayers).toEqual(["gote"]);
    // 同じ局面から何度でも進められる（覚えた局面は書き換わらない）
    const [again] = store.simulate([
      { handle: h!, playerId: "sente", actionId: root.legalActionIds[0]! },
    ]);
    expect(again!.stateTensor).toEqual(res!.stateTensor);
    expect(again!.handle).not.toBe(res!.handle);
    expect(store.size).toBe(3);
    // グループごと捨てる
    store.release([], ["g1"]);
    expect(store.size).toBe(0);
    const [gone] = store.simulate([{ handle: Number(res!.handle), playerId: "gote", actionId: 0 }]);
    expect(gone!.error).toStartWith(STATE_NOT_FOUND);
  });

  it("番号を使い回さず、別の表・別の起動の番号は無い番号として扱うこと", () => {
    const root = shogiRoot();
    const a = new StateStore(1, 5);
    const [h1] = a.register("g", "shogi", [root.stateJson]);
    a.release([h1!], []);
    const [h2] = a.register("g", "shogi", [root.stateJson]);
    expect(h2).not.toBe(h1);
    // 同じ持ち主の番号で立て直した表（起動ごとの ID が違う）は、前の番号を知らない
    const restarted = new StateStore(1, 6);
    restarted.register("g", "shogi", [root.stateJson]);
    expect(restarted.getJson([h2!])).toEqual([""]);
    expect(
      restarted.simulate([{ handle: h2!, playerId: "sente", actionId: 0 }])[0]!.error,
    ).toStartWith(STATE_NOT_FOUND);
    expect(a.getJson([0, -1, 1.5, encodeHandle(5, 2, 1)])).toEqual(["", "", "", ""]);
  });

  it("読めない JSON・知らないゲームは 0、終局した局面は覚えないこと", () => {
    const store = new StateStore(0, 1);
    expect(store.register("g", "shogi", ["{", "null"])).toEqual([0, 0]);
    expect(store.register("g", "nope", ["{}"])).toEqual([0]);
    // 将棋の頭金（test: grpc-server.test.ts と同じ局面）
    const I = (x: number, y: number) => y * 9 + x;
    const state = JSON.parse(shogiRoot().stateJson);
    state.board = new Array(81).fill(0);
    state.board[I(4, 0)] = -8;
    state.board[I(4, 2)] = 4;
    state.board[I(4, 8)] = 8;
    state.hands = { 1: { 5: 1 }, "-1": {} };
    state.positionHistory = [];
    const [h] = store.register("mate", "shogi", [JSON.stringify(state)]);
    const [res] = store.simulate([{ handle: h!, playerId: "sente", actionId: I(4, 1) * 27 + 24 }]);
    expect(res).toMatchObject({ isFinished: true, reward: 1, handle: 0, error: "" });
    expect(store.size).toBe(1);
  });

  it("しばらく使われないグループを捨てること", () => {
    const root = shogiRoot();
    const store = new StateStore(0, 1);
    store.register("old", "shogi", [root.stateJson]);
    store.register("new", "shogi", [root.stateJson]);
    expect(store.sweepIdle(Date.now() + 10_000, 60_000)).toEqual([]);
    expect(store.sweepIdle(Date.now() + 120_000, 60_000).sort()).toEqual(["new", "old"]);
    expect(store.size).toBe(0);
  });
});

describe("gRPC の局面の番号（Worker あり）", () => {
  let server: grpc.Server;
  let client: TrainingServiceClient;
  let pool: SimulationPool;
  const call = <T>(fn: (cb: (err: grpc.ServiceError | null, res?: T) => void) => void) =>
    new Promise<T>((resolve, reject) => fn((err, res) => (err ? reject(err) : resolve(res!))));

  beforeAll(async () => {
    pool = await SimulationPool.start({ workers: 3, minChunk: 2, extensionsDir: "/nonexistent" });
    const started = await startRlGrpcServer(0, { pool });
    server = started.server;
    const proto = grpc.loadPackageDefinition(packageDefinition) as unknown as ProtoGrpcType;
    client = new proto.universal_game_engine.TrainingService(
      `127.0.0.1:${started.port}`,
      grpc.credentials.createInsecure(),
    );
  });

  afterAll(() => {
    client?.close();
    server?.forceShutdown();
    pool?.close();
  });

  const register = (group: string, stateJson: string[]) =>
    call<{ handles: string[] }>((cb) =>
      client.RegisterStates({ group, gameType: "shogi", stateJson }, cb),
    ).then((r) => r.handles.map(Number));
  const simulateHandles = (items: { handle: number; playerId: string; actionId: number }[]) =>
    call<{ items: HandleSimulateResponse__Output[] }>((cb) =>
      client.SimulateHandles({ items }, cb),
    ).then((r) => r.items);

  it("局面の JSON を渡す BatchSimulate と同じ観測・合法手・報酬を返し、GetStates で同じ局面を取り出せること", async () => {
    const root = shogiRoot();
    const [h] = await register("game-a", [root.stateJson]);
    expect(handleOwner(h!)).not.toBe(MAIN_THREAD_OWNER);
    const actions = [...root.legalActionIds, 0]; // 末尾は不正な手
    const viaHandles = await simulateHandles(
      actions.map((actionId) => ({ handle: h!, playerId: "sente", actionId })),
    );
    const viaJson = await call<{ items: SimulateResponse__Output[] }>((cb) =>
      client.BatchSimulate(
        {
          items: actions.map((actionId) => ({
            gameType: "shogi",
            stateJson: root.stateJson,
            playerId: "sente",
            actionId,
          })),
        },
        cb,
      ),
    ).then((r) => r.items);
    expect(viaHandles.length).toBe(actions.length);
    viaHandles.forEach((res, i) => {
      const json = viaJson[i]!;
      expect(res.stateTensor).toEqual(json.stateTensor);
      expect(res.legalActionIds).toEqual(json.legalActionIds);
      expect(res.reward).toBe(json.reward);
      expect(res.activePlayers).toEqual(json.activePlayers);
      expect(res.error).toBe(json.error);
    });
    expect(viaHandles.at(-1)!.error).toContain("Invalid action");

    // 番号の局面を取り出すと、JSON の経路で進めた局面と同じ盤面
    const states = await call<{ stateJson: string[] }>((cb) =>
      client.GetStates({ handles: [Number(viaHandles[0]!.handle), 12345] }, cb),
    ).then((r) => r.stateJson);
    expect(JSON.parse(states[0]!).board).toEqual(JSON.parse(viaJson[0]!.stateJson).board);
    expect(states[1]).toBe("");
  });

  it("グループは Worker に散らばり、捨てた番号・グループは STATE_NOT_FOUND になること", async () => {
    const root = shogiRoot();
    const handles = await Promise.all(["g1", "g2", "g3"].map((g) => register(g, [root.stateJson])));
    const owners = new Set(handles.map(([h]) => handleOwner(h!)));
    expect(owners.size).toBe(3);

    const [child] = await simulateHandles([
      { handle: handles[0]![0]!, playerId: "sente", actionId: root.legalActionIds[0]! },
    ]);
    // 子の局面は親と同じ Worker に置かれる
    expect(handleOwner(Number(child!.handle))).toBe(handleOwner(handles[0]![0]!));

    await call((cb) => client.ReleaseStates({ handles: [handles[1]![0]!], groups: ["g1"] }, cb));
    const after = await simulateHandles([
      { handle: handles[0]![0]!, playerId: "sente", actionId: root.legalActionIds[0]! },
      { handle: Number(child!.handle), playerId: "gote", actionId: 0 },
      { handle: handles[1]![0]!, playerId: "sente", actionId: root.legalActionIds[0]! },
      { handle: handles[2]![0]!, playerId: "sente", actionId: root.legalActionIds[0]! },
      { handle: 987654321, playerId: "sente", actionId: 0 },
    ]);
    expect(after.map((r) => r.error.startsWith(STATE_NOT_FOUND))).toEqual([
      true,
      true,
      true,
      false,
      true,
    ]);
  });

  it("Worker が落ちたら、その Worker の局面は STATE_NOT_FOUND になり、立て直した後は新しく登録できること", async () => {
    const root = shogiRoot();
    const [h] = await register("crash", [root.stateJson]);
    const owner = handleOwner(h!);
    pool.terminateWorkerForTest(owner);
    for (let i = 0; i < 100 && pool.readyWorkers < 3; i++) await Bun.sleep(50);
    expect(pool.readyWorkers).toBe(3);
    const [lost] = await simulateHandles([{ handle: h!, playerId: "sente", actionId: 0 }]);
    expect(lost!.error).toStartWith(STATE_NOT_FOUND);
    // 同じグループでも新しく登録すれば使える（落ちる前の番号とは別の番号）
    const [fresh] = await register("crash", [root.stateJson]);
    expect(fresh).not.toBe(h);
    const [ok] = await simulateHandles([
      { handle: fresh!, playerId: "sente", actionId: root.legalActionIds[0]! },
    ]);
    expect(ok!.error).toBe("");
  });
});
