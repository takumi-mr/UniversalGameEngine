// apps/rl-server/simPool.test.ts
// BatchSimulate を Worker に分けても、メインスレッドだけで計算したときと同じ結果（順番・個別の失敗）になること。
// Worker が落ちても、その分を計算し直して返し、Worker を立て直すこと
import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import type * as grpc from "@grpc/grpc-js";
import { SimulationPool } from "@engine/rl-server/simPool";
import { itemRanges, packageDefinition, simulateEncodedItems } from "@engine/rl-server/wire";
import { lookupGame } from "@engine/rl-server/simulate";
import { RlEnvironment } from "@engine/shared/rl/RlEnvironment";
import type { SimulateRequest } from "@engine/shared/network/generated/universal_game_engine/SimulateRequest";
import type { SimulateResponse__Output } from "@engine/shared/network/generated/universal_game_engine/SimulateResponse";

const batchMethod = (
  packageDefinition["universal_game_engine.TrainingService"] as grpc.ServiceDefinition
)["BatchSimulate"]!;
const encode = (items: SimulateRequest[]): Buffer => batchMethod.requestSerialize({ items });
const decode = (bytes: Uint8Array): SimulateResponse__Output[] =>
  (batchMethod.responseDeserialize(Buffer.from(bytes)) as { items: SimulateResponse__Output[] })
    .items;

/** 将棋の初期局面の全合法手（と不正な手・知らないゲーム）を並べた Batch */
function shogiItems(): SimulateRequest[] {
  const found = lookupGame("shogi");
  if (!found.ok) throw new Error(found.error);
  const root = new RlEnvironment(found.game).reset(["sente", "gote"]);
  const items: SimulateRequest[] = root.legalActionIds.map((actionId) => ({
    gameType: "shogi",
    stateJson: root.stateJson,
    playerId: "sente",
    actionId,
  }));
  // 途中に失敗する件を混ぜる（個別に error で返り、ほかの件は影響を受けない）
  items.splice(5, 0, {
    gameType: "shogi",
    stateJson: root.stateJson,
    playerId: "gote",
    actionId: 0,
  });
  items.splice(12, 0, {
    gameType: "nope",
    stateJson: root.stateJson,
    playerId: "sente",
    actionId: 0,
  });
  return items;
}

/** 局面は毎回シードが違うので、比べるのは盤面と観測・合法手・報酬・失敗 */
const comparable = (items: SimulateResponse__Output[]) =>
  items.map((r) => ({
    board: r.stateJson ? (JSON.parse(r.stateJson) as { board: unknown }).board : null,
    stateTensor: r.stateTensor,
    legalActionIds: r.legalActionIds,
    reward: r.reward,
    isFinished: r.isFinished,
    activePlayers: r.activePlayers,
    error: r.error,
  }));

describe("SimulationPool", () => {
  let pool: SimulationPool;

  beforeAll(async () => {
    pool = await SimulationPool.start({ workers: 3, minChunk: 2, extensionsDir: "/nonexistent" });
  });

  afterAll(() => pool?.close());

  it("Worker に分けても、メインスレッドで計算したときと同じ結果を同じ順番で返すこと", async () => {
    expect(pool.readyWorkers).toBe(3);
    const items = shogiItems();
    const request = encode(items);
    const parallel = decode(await pool.runEncoded(request));
    const local = decode(simulateEncodedItems(request));
    expect(parallel.length).toBe(items.length);
    expect(comparable(parallel)).toEqual(comparable(local));
    expect(parallel[5]!.error).toContain("Invalid action");
    expect(parallel[12]!.error).toContain("Unknown game type");
    expect(parallel.filter((r) => r.error === "").length).toBe(items.length - 2);
  });

  it("同時にいくつ来ても、それぞれ自分の結果を受け取ること", async () => {
    const items = shogiItems();
    const batches = [items.slice(0, 7), items.slice(7, 20), items, items.slice(3, 4)];
    const results = await Promise.all(batches.map((b) => pool.runEncoded(encode(b))));
    results.forEach((encoded, i) => {
      expect(comparable(decode(encoded))).toEqual(
        comparable(decode(simulateEncodedItems(encode(batches[i]!)))),
      );
    });
  });

  it("空の Batch は空を返すこと", async () => {
    expect(decode(await pool.runEncoded(encode([])))).toEqual([]);
  });

  it("Worker が落ちても結果を返し、Worker を立て直すこと", async () => {
    const items = shogiItems();
    const request = encode(items);
    const expected = comparable(decode(simulateEncodedItems(request)));
    // 計算を頼んだ直後に落とす（その Worker の分はメインスレッドで計算し直される）
    const pending = pool.runEncoded(request);
    pool.terminateWorkerForTest(0);
    expect(comparable(decode(await pending))).toEqual(expected);
    // 落ちた Worker は外れ、しばらくすると立て直される
    for (let i = 0; i < 100 && pool.readyWorkers < 3; i++) await Bun.sleep(50);
    expect(pool.readyWorkers).toBe(3);
    expect(comparable(decode(await pool.runEncoded(request)))).toEqual(expected);
  });

  it("壊れたバイト列は例外になること", async () => {
    // フィールド 1（長さ付き）の長さが中身より長い
    const broken = new Uint8Array([0x0a, 0x10, 0x01]);
    expect(() => itemRanges(broken)).toThrow("Malformed protobuf");
    await expect(pool.runEncoded(broken)).rejects.toThrow("Malformed protobuf");
  });

  it("知らないフィールドは読み飛ばすこと", () => {
    const items = shogiItems().slice(0, 3);
    const request = encode(items);
    // 先頭にフィールド 2（varint）を足しても items の区切りは変わらない
    const withUnknown = new Uint8Array([0x10, 0x05, ...request]);
    expect(itemRanges(withUnknown).length).toBe(3);
  });
});
