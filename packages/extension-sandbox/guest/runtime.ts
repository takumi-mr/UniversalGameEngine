// packages/extension-sandbox/guest/runtime.ts
//
// QuickJS（サンドボックス）の中で、バンドルより先に動かすコード。ホスト（sandbox.ts）が SDK・zod と一緒に 1 本にまとめて
// （guestRuntime.ts）評価する。
// - バンドルの共有モジュールの窓口（globalThis.__UGE_SHARED__）に、この中にまとめた SDK・zod を置く
//   （ホストの core と同じもの。Vue・three は渡さない）
// - ホストから呼ばれる窓口 __uge_call（番号の関数を呼ぶ）と __uge_export（読み込んだエントリを渡す）
// - QuickJS に無い structuredClone・console を足し、Math.random はホストのものを呼ぶ（適合性テストが使ったことを見つけられる）
//
// ホストの関数（__uge_host_*）はホストがこのコードより先に置き、ここで取り込んでからグローバルから消す。
import "@engine/extension-sandbox/guest/polyfills";
import * as sdk from "@engine/sdk";
import * as bundle from "@engine/sdk/extension/bundle";
import * as scenario from "@engine/sdk/helpers/ScenarioEngine";
import * as prediction from "@engine/sdk/prediction";
import * as gameUI from "@engine/sdk/ui/GameUI";
import * as board from "@engine/sdk/ui/board";
import * as revealed from "@engine/sdk/ui/revealed";
import * as sound from "@engine/sdk/ui/sound";
import * as zod from "zod";
import {
  decodeJson,
  encodeJson,
  errorPayload,
  mayContainTags,
  TAG,
  type ThrownError,
} from "@engine/extension-sandbox/codec";
import { hostApi } from "@engine/extension-sandbox/guest/polyfills";

type AnyFn = (...args: unknown[]) => unknown;

const modules: Record<string, unknown> = {
  "@engine/sdk": sdk,
  "@engine/sdk/extension/bundle": bundle,
  "@engine/sdk/helpers/ScenarioEngine": scenario,
  "@engine/sdk/prediction": prediction,
  "@engine/sdk/ui/GameUI": gameUI,
  "@engine/sdk/ui/board": board,
  // 画面向けの SDK のうち Vue を使わないもの（効果音の定義・ヘルプ・revealed）。ホストのページは効果音（ui.sound の遅延チャンク）を
  // サンドボックスで読むので、そこから import される。Vue の道具（defineVueBoard・useGameSession など）は無い
  "@engine/sdk/ui": { ...gameUI, ...revealed, ...sound },
  zod,
};

const g = globalThis as Record<string, unknown>;

g[bundle.SHARED_MODULES_GLOBAL] = {
  import(id: string): Promise<unknown> {
    return Object.hasOwn(modules, id)
      ? Promise.resolve(modules[id])
      : Promise.reject(new Error(`[extension] This host does not provide "${id}" to extensions`));
  },
} satisfies bundle.SharedModuleRegistry;

// --- この中の関数をホストから番号で呼べるようにする ---

const functions = new Map<number, { fn: AnyFn; self: unknown }>();
const ids = new Map<AnyFn, Map<unknown, number>>();
let nextId = 1;

function register(fn: AnyFn, self: unknown): number {
  let bySelf = ids.get(fn);
  if (!bySelf) ids.set(fn, (bySelf = new Map()));
  const known = bySelf.get(self);
  if (known !== undefined) return known;
  const id = nextId++;
  bySelf.set(self, id);
  functions.set(id, { fn, self });
  return id;
}

/** ホストの呼び出しの結果（"u" / "=" + JSON / "!" + JSON）を値にする。例外ならここで投げる */
function readResult(payload: string): unknown {
  if (payload === "u") return undefined;
  if (payload.startsWith("=")) return decodeJson(payload.slice(1), hostStub);
  const e = JSON.parse(payload.slice(1)) as ThrownError;
  const err = new Error(e.message);
  err.name = e.name;
  throw err;
}

/** ホストの関数（番号）を呼ぶ関数 */
function hostStub(id: number): AnyFn {
  return (...args: unknown[]) => readResult(hostApi.call(id, encodeJson(args, { register })));
}

function deepFreeze(value: unknown): void {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return;
  for (const key of Object.getOwnPropertyNames(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  Object.freeze(value);
}

/**
 * 呼び出しの結果を返す形にする。結果は JSON にできる値（状態・アクション）なので、まず JSON.stringify だけで済ませ、
 * 印のキー（"$uge"）を含むときだけ codec で包み直す（ホストが印と取り違えないように）
 */
function writeResult(result: unknown): string {
  if (result === undefined) return "u";
  if (result instanceof Promise)
    return `=${JSON.stringify({ [TAG]: "promise", id: track(result) })}`;
  const json = JSON.stringify(result);
  if (json === undefined) return "u";
  return mayContainTags(json) ? `=${encodeJson(result, { register })}` : `=${json}`;
}

/**
 * ホストが番号の関数を呼ぶ。frozenMask のビットが立っている引数は凍結する
 * （ホストで凍結されていた値。書き換えるルールを、ホストで動かしたときと同じく例外にする）
 */
g.__uge_call = (id: number, argsJson: string, frozenMask: number): string => {
  const entry = functions.get(id);
  if (!entry) return errorPayload(new Error(`[sandbox] Unknown function #${id}`));
  try {
    const args = decodeJson(argsJson, hostStub, resolveSlot) as unknown[];
    if (frozenMask) args.forEach((arg, i) => (frozenMask & (1 << i) ? deepFreeze(arg) : 0));
    return writeResult(entry.fn.apply(entry.self, args));
  } catch (err) {
    return errorPayload(err);
  }
};

// --- 関数が返した Promise ---
// ホストは呼び出しの後に溜まった処理（executePendingJobs）を進めてから __uge_settle で結果を受け取る。
// 遅延ロード（`() => import("./sound")`）・async 関数（prepareCreateOptions）は、待つもの（タイマー・通信）が無いのでその場で決着する

interface Tracked {
  state: "pending" | "fulfilled" | "rejected";
  value?: unknown;
}

const promises = new Map<number, Tracked>();
let nextPromiseId = 1;

function track(promise: Promise<unknown>): number {
  const id = nextPromiseId++;
  const entry: Tracked = { state: "pending" };
  promises.set(id, entry);
  promise.then(
    (value) => {
      entry.state = "fulfilled";
      entry.value = value;
    },
    (err: unknown) => {
      entry.state = "rejected";
      entry.value = err;
    },
  );
  return id;
}

/** Promise の結果（"p" はまだ決着していない）。受け取ったら忘れる */
g.__uge_settle = (id: number): string => {
  const entry = promises.get(id);
  if (!entry) return errorPayload(new Error(`[sandbox] Unknown promise #${id}`));
  if (entry.state === "pending") return "p";
  promises.delete(id);
  if (entry.state === "rejected") return errorPayload(entry.value);
  try {
    // 決着した値は遅延ロードしたモジュール（関数を持つ）であることが多いので、いつも codec で包む
    return entry.value === undefined ? "u" : `=${encodeJson(entry.value, { register })}`;
  } catch (err) {
    return errorPayload(err);
  }
};

// --- 覚えておく引数 ---
// ホストは同じ中身の大きな状態を続けて何度も渡す（合法手を列挙し、手ごとに isValidAction する等）。JSON.parse は
// QuickJS では重いので、ホストが番号（slot）を付けた引数は解析して凍結したものを覚えておき、次からは番号だけを受け取る。
// 凍結するのは、覚えた値を書き換えられると次の呼び出しに漏れるため（ホストでも開発中のエンジンは状態を凍結して渡す）。

const slots: unknown[] = [];

function resolveSlot(k: number): unknown {
  if (!(k in slots)) throw new Error(`[sandbox] Unknown argument slot #${k}`);
  return slots[k];
}

g.__uge_slot = (k: number, json: string): string => {
  try {
    const value = JSON.parse(json) as unknown;
    deepFreeze(value);
    slots[k] = value;
    return "u";
  } catch (err) {
    return errorPayload(err);
  }
};

/** 読み込んだエントリ（ホストの起動用のモジュールが __uge_entry に置く）の default export を渡す */
g.__uge_export = (): string => {
  try {
    const ns = g.__uge_entry as { default?: unknown } | undefined;
    let cycles = 0;
    const json = encodeJson(ns?.default, { register, onCycle: () => cycles++ });
    if (cycles > 0)
      hostApi.log("warn", `${cycles} circular reference(s) in the entry were dropped`);
    return `=${json}`;
  } catch (err) {
    return errorPayload(err);
  }
};

// メタ系のゲーム（他のゲームを種目に持つ）のために、サブゲームはホストのレジストリから引く
sdk.setSubGameResolver(
  (type) => readResult(hostApi.subGame(type)) as ReturnType<typeof sdk.resolveSubGame>,
);
