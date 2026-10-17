// apps/rl-server/wire.ts
//
// BatchSimulate を protobuf のバイト列のまま扱うための部品（メインスレッドで読み書きを全部すると、そこが詰まって
// Worker を増やしても速くならないため）。
// BatchSimulateRequest / BatchSimulateResponse はどちらも `repeated <message> items = 1;` だけのメッセージなので、
// バイト列は「タグ 0x0A・長さ・中身」の並び。メインスレッドはこの区切りを見つけて切り分け・連結するだけで、
// 1 件ずつの読み込み（SimulateRequest）と書き出し（SimulateResponse）は Worker（とメインスレッドの予備の経路）が行う。
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import path from "path";
import { simulateOnce } from "@engine/rl-server/simulate";
import type { SimulateRequest } from "@engine/shared/network/generated/universal_game_engine/SimulateRequest";
import type { SimulateResponse } from "@engine/shared/network/generated/universal_game_engine/SimulateResponse";
import type { HandleSimulateResponse } from "@engine/shared/network/generated/universal_game_engine/HandleSimulateResponse";

const PROTO_PATH = path.resolve(__dirname, "../../packages/shared/network/game.proto");

/** gRPC のサーバー・クライアントと同じ読み込み方（フィールド名・既定値の扱いをそろえる） */
export const packageDefinition = protoLoader.loadSync(PROTO_PATH, {
  keepCase: false,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});

// SimulateRequest / SimulateResponse の読み書きは、同じ形を持つ Simulate（unary）の定義のものを使う
const simulateMethod = (
  packageDefinition["universal_game_engine.TrainingService"] as grpc.ServiceDefinition
)["Simulate"]!;
const decodeRequest = (bytes: Uint8Array): SimulateRequest =>
  simulateMethod.requestDeserialize(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
const encodeResponse = (res: SimulateResponse): Uint8Array => simulateMethod.responseSerialize(res);

const ITEMS_TAG = 0x0a; // フィールド 1・長さ付き（wire type 2）

function readVarint(buf: Uint8Array, pos: number): [value: number, next: number] {
  let value = 0;
  let shift = 0;
  for (;;) {
    if (pos >= buf.length) throw new Error("Malformed protobuf: truncated varint");
    const byte = buf[pos++]!;
    value += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) return [value, pos];
    shift += 7;
    if (shift > 49) throw new Error("Malformed protobuf: varint too long");
  }
}

function writeVarint(value: number, out: number[]): void {
  while (value >= 0x80) {
    out.push((value % 0x80) | 0x80);
    value = Math.floor(value / 0x80);
  }
  out.push(value);
}

/** items（フィールド 1）の 1 件ずつの、タグから中身の終わりまでの範囲 [start, end)。ほかのフィールドは読み飛ばす */
export function itemRanges(buf: Uint8Array): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let pos = 0;
  while (pos < buf.length) {
    const start = pos;
    const [tag, afterTag] = readVarint(buf, pos);
    const wireType = tag & 7;
    pos = afterTag;
    if (wireType === 0) pos = readVarint(buf, pos)[1];
    else if (wireType === 1) pos += 8;
    else if (wireType === 5) pos += 4;
    else if (wireType === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      pos = afterLen + len;
    } else throw new Error(`Malformed protobuf: unsupported wire type ${wireType}`);
    if (pos > buf.length) throw new Error("Malformed protobuf: truncated field");
    if (tag === ITEMS_TAG) ranges.push([start, pos]);
  }
  return ranges;
}

/** items の並び（タグ・長さ・中身の繰り返し）の中身を 1 件ずつ取り出す */
function itemPayloads(segment: Uint8Array): Uint8Array[] {
  return itemRanges(segment).map(([start, end]) => {
    const [, afterTag] = readVarint(segment, start);
    const [, afterLen] = readVarint(segment, afterTag);
    return segment.subarray(afterLen, end);
  });
}

/**
 * BatchSimulateRequest の items の並び（の一部）を読んで 1 件ずつ適用し、BatchSimulateResponse の items の並びとして書き出す。
 * 返したバイト列は、順番どおりに連結すればそのまま BatchSimulateResponse になる
 */
export function simulateEncodedItems(segment: Uint8Array): Uint8Array {
  const encoded = itemPayloads(segment).map((payload) => {
    let res: SimulateResponse;
    try {
      res = simulateOnce(decodeRequest(payload));
    } catch (err) {
      // 読めない 1 件だけを失敗にする（ほかの件は返す）
      res = {
        stateJson: "",
        stateTensor: [],
        legalActionIds: [],
        reward: 0,
        isFinished: false,
        activePlayers: [],
        error: `Malformed SimulateRequest: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    return encodeResponse(res);
  });
  const header: number[] = [];
  let total = 0;
  const parts = encoded.map((bytes) => {
    header.length = 0;
    header.push(ITEMS_TAG);
    writeVarint(bytes.length, header);
    const prefix = Uint8Array.from(header);
    total += prefix.length + bytes.length;
    return [prefix, bytes] as const;
  });
  const out = new Uint8Array(total);
  let offset = 0;
  for (const [prefix, bytes] of parts) {
    out.set(prefix, offset);
    offset += prefix.length;
    out.set(bytes, offset);
    offset += bytes.length;
  }
  return out;
}

// ------------------------------------------------------------------ SimulateHandles
// 局面の番号での探索（stateStore.ts）。リクエストは小さい（番号・プレイヤー・行動）のでメインスレッドで読み、
// 結果（観測・合法手）は Worker が items の 1 件ずつのバイト列に書き出す。メインスレッドは入力の順番に並べて連結するだけ。
const simulateHandlesMethod = (
  packageDefinition["universal_game_engine.TrainingService"] as grpc.ServiceDefinition
)["SimulateHandles"]!;

/** 結果を 1 件ずつ、SimulateHandlesResponse の items の 1 件（タグ・長さ・中身）のバイト列にする。連結して返す */
export function encodeHandleResults(results: readonly HandleSimulateResponse[]): {
  bytes: Uint8Array;
  lengths: number[];
} {
  // items が 1 件だけの SimulateHandlesResponse は、そのまま items の 1 件分のバイト列になる
  const parts = results.map(
    (res): Uint8Array => simulateHandlesMethod.responseSerialize({ items: [res] }),
  );
  return { bytes: concatBytes(parts), lengths: parts.map((p) => p.length) };
}

/** encodeHandleResults の連結を 1 件ずつに戻す */
export function splitByLengths(bytes: Uint8Array, lengths: readonly number[]): Uint8Array[] {
  const out: Uint8Array[] = [];
  let offset = 0;
  for (const n of lengths) {
    out.push(bytes.subarray(offset, offset + n));
    offset += n;
  }
  return out;
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}
