// packages/extension-sandbox/sandboxCore.ts
//
// ビルド済みの拡張機能（バンドル）のサーバー向けのコードを、QuickJS（WASM）の中で動かすサンドボックス。
// バンドルは誰が書いたか分からないコードなので、ホストのプロセス（ブラウザならページ）で import しない
// （import するとファイル・ネットワーク・環境変数・子プロセス、ブラウザならトークンと画面に何でも触れる）。サンドボックスの中から見えるのは:
//   - ECMAScript の組み込み（Object・JSON・Math・Date など）と、足したもの（structuredClone・console）
//   - ホストの core と同じ共有モジュール（SDK・zod。guest/runtime.ts がまとめて持つ）
//   - バンドル自身のファイル（相対パスの import だけ。Node の組み込み・パッケージは import できない）
// ホストの値はいつも JSON の複製で渡り（codec.ts）、関数は番号で呼ぶ。サンドボックスからホストへ渡る関数は、
// 呼び出しの間だけ使える引数（乱数・ヘルプの ctx）と、サブゲームのルールセット（メタ系のゲーム）だけ。
// サンドボックスの関数が Promise を返したら（遅延ロード・async 関数）、その場で溜まった処理を進めて決着させ、ホストの Promise にして返す
// （タイマー・通信は無いので、待つものが無ければその場で決着する。決着しなければ失敗にする）。
//
// 上限: 1 回の呼び出し（ホストから呼んで戻るまで。中でホストを呼び返した時間も含む）の時間、メモリ、スタック。
// 超えると SandboxError（code: TIMEOUT / OUT_OF_MEMORY）になり、ホストの側ではその呼び出しが例外になるだけで済む
// （無限ループするルールでサーバーが止まらない）。拡張機能ごとに WASM のインスタンスを分ける。
//
// importEntry が返すのはモジュールに見立てた { default }。中身はエントリの default export の複製で、関数は
// サンドボックスの関数を呼ぶ関数（同期）になっている。@engine/sdk/extension/loader の importEntry にそのまま渡せる。
//
// このファイルは Node / Bun の API を使わない（ブラウザのフロントも使う）。QuickJS の WASM と、最初に評価するゲスト側のコードは
// 呼び出し側が渡す（SandboxEngine）。サーバーは sandbox.ts（既定の SandboxEngine を置く）から使う。
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSSyncVariant,
} from "quickjs-emscripten-core";
import { resolveSubGame } from "@engine/sdk";
import {
  decodeJson,
  encodeJson,
  errorPayload,
  isPlainData,
  TAG,
  type ThrownError,
} from "@engine/extension-sandbox/codec";

/** サンドボックスを動かすもの: QuickJS の WASM（の variant）と、最初に評価するゲスト側のコード（guest/runtime.ts をまとめたもの） */
export interface SandboxEngine {
  variant: QuickJSSyncVariant;
  guestRuntime: () => Promise<string>;
}

let defaultEngine: (() => SandboxEngine) | null = null;

/** create に engine を渡さないときに使うもの（サーバーは sandbox.ts が置く） */
export function setDefaultSandboxEngine(engine: () => SandboxEngine): void {
  defaultEngine = engine;
}

// バンドルの中のパス（"/" 区切りの相対パス）の操作。node:path の posix と同じ結果になるものだけ
function dirnameOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "." : path.slice(0, i) || "/";
}

function normalizePath(path: string): string {
  const absolute = path.startsWith("/");
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") out.pop();
      else if (!absolute) out.push("..");
    } else out.push(seg);
  }
  const joined = out.join("/");
  return absolute ? `/${joined}` : joined || ".";
}

export interface SandboxLimits {
  /** 1 回の呼び出しの上限（ms） */
  callTimeoutMs: number;
  /** 読み込み（SDK・zod の準備と、エントリのトップレベルの実行）の上限（ms） */
  loadTimeoutMs: number;
  /** サンドボックスのメモリの上限（bytes） */
  memoryBytes: number;
  /** スタックの上限（bytes） */
  stackBytes: number;
}

export const DEFAULT_SANDBOX_LIMITS: SandboxLimits = {
  callTimeoutMs: 5_000,
  loadTimeoutMs: 15_000,
  memoryBytes: 256 * 1024 * 1024,
  stackBytes: 1024 * 1024,
};

/**
 * サンドボックスの失敗:
 *   TIMEOUT        呼び出しが callTimeoutMs を過ぎた
 *   OUT_OF_MEMORY  memoryBytes を超えた
 *   GUEST_ERROR    サンドボックスの中のコードが例外を投げた
 *   LOAD_FAILED    エントリを読み込めなかった（import できないモジュールなど）
 *   DISPOSED       捨てたサンドボックスを呼んだ
 */
export type SandboxErrorCode =
  | "TIMEOUT"
  | "OUT_OF_MEMORY"
  | "GUEST_ERROR"
  | "LOAD_FAILED"
  | "DISPOSED";

export class SandboxError extends Error {
  readonly code: SandboxErrorCode;
  constructor(code: SandboxErrorCode, message: string, guestStack?: string) {
    super(message);
    this.name = "SandboxError";
    this.code = code;
    if (guestStack) this.stack = `${this.name}: ${message}\n${guestStack}`;
  }
}

export type SandboxLogger = (level: string, message: string) => void;

export interface ExtensionSandboxOptions {
  /** QuickJS とゲスト側のコード（既定は setDefaultSandboxEngine で置いたもの） */
  engine?: SandboxEngine;
  /** ログ・エラーに出す名前（拡張機能の id） */
  name: string;
  /** バンドルのファイル（ルートからの相対パス → 中身）。サンドボックスが import できるのはここにあるものだけ */
  files: ReadonlyMap<string, string>;
  limits?: Partial<SandboxLimits>;
  /** サンドボックスの console の出力先（既定はホストの console に名前を付けて出す） */
  log?: SandboxLogger;
  /** メタ系のゲームが引くサブゲーム（既定はホストの SDK の resolveSubGame。ゲームのレジストリ） */
  resolveSubGame?: (type: string) => unknown;
  /**
   * バンドルより先にサンドボックスの globalThis に置く値（JSON にできるものだけ）。
   * ホストのページはバンドルの URL（@engine/sdk/extension/bundle の ASSET_BASE_GLOBAL）を置く
   */
  globals?: Readonly<Record<string, string | number | boolean>>;
}

type AnyFn = (...args: unknown[]) => unknown;

/** console の出力の上限（10 秒あたりの行数）。超えた分は捨てる（ログを溢れさせない） */
const LOG_LINES_PER_WINDOW = 200;
const LOG_WINDOW_MS = 10_000;

const BOOT_MODULE = "__uge_boot__.js";

/** サンドボックスに覚えさせる引数の数と、覚えさせる大きさ（JSON の文字数）の下限（slotRef） */
const SLOT_COUNT = 8;
const SLOT_MIN_BYTES = 512;

/** 解決できなかった import の名前（resolveImport が付け、モジュールの読み込みが断る） */
// バンドルの中のパスは ":" を含まない（isSafeBundlePath）ので、ファイルの名前と重ならない
const UNRESOLVED_PREFIX = "uge:unresolved:";
const UNRESOLVED = /^uge:unresolved:(package|outside):(.*)$/s;

function unresolvedMessage(kind: string, requested: string): string {
  return kind === "outside"
    ? `"${requested}" points outside the bundle`
    : `"${requested}" cannot be imported: extensions run in a sandbox and can import only their own files ` +
        `(Node built-in modules and packages are not available; shared modules come from the host)`;
}

const defaultLogger =
  (name: string): SandboxLogger =>
  (level, message) => {
    const line = `[extension ${name}] ${message}`;
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  };

function describeGuestError(dumped: unknown): ThrownError {
  if (dumped && typeof dumped === "object") {
    const e = dumped as Partial<ThrownError>;
    return { name: String(e.name ?? "Error"), message: String(e.message ?? ""), stack: e.stack };
  }
  return { name: "Error", message: String(dumped) };
}

export class ExtensionSandbox {
  readonly name: string;
  readonly limits: SandboxLimits;
  private readonly runtime: QuickJSRuntime;
  private readonly ctx: QuickJSContext;
  private readonly files: ReadonlyMap<string, string>;
  private readonly log: SandboxLogger;
  private readonly callHandle: QuickJSHandle;
  private readonly exportHandle: QuickJSHandle;
  private readonly slotHandle: QuickJSHandle;
  private readonly settleHandle: QuickJSHandle;
  private readonly guestStubs = new Map<number, AnyFn>();
  /** 凍結された引数の JSON（中身が変わらないので覚えておく） */
  private readonly frozenJson = new WeakMap<object, string>();
  /** サンドボックスに覚えさせた引数の JSON（番号ごと）と、その逆引き */
  private readonly slotJson: (string | undefined)[] = [];
  private readonly slotByJson = new Map<string, number>();
  private nextSlot = 0;
  /** サンドボックスから呼べるホストの関数 */
  private readonly hostFunctions = new Map<number, { fn: AnyFn; self: unknown }>();
  /** ずっと使える（呼び出しの後も残す）ホストの関数の番号。同じ関数は同じ番号にする */
  private readonly permanentIds = new Map<AnyFn, Map<unknown, number>>();
  private nextHostId = 1;
  private depth = 0;
  private deadline = Infinity;
  /** 今の締切の長さ（エラーの文言用） */
  private deadlineMs = 0;
  private timedOut = false;
  private disposed = false;
  private bootCount = 0;
  private logWindowStart = 0;
  private logLines = 0;

  private constructor(
    runtime: QuickJSRuntime,
    ctx: QuickJSContext,
    options: ExtensionSandboxOptions,
    limits: SandboxLimits,
    guestRuntime: string,
  ) {
    this.runtime = runtime;
    this.ctx = ctx;
    this.name = options.name;
    this.files = options.files;
    this.limits = limits;
    this.log = options.log ?? defaultLogger(options.name);

    runtime.setMemoryLimit(limits.memoryBytes);
    runtime.setMaxStackSize(limits.stackBytes);
    runtime.setInterruptHandler(() => {
      if (Date.now() <= this.deadline) return false;
      this.timedOut = true;
      return true;
    });
    // 解決（normalizer）のエラーは QuickJS に伝わらないので、解決できないものは印を付けた名前にして読み込みで断る
    runtime.setModuleLoader(
      (moduleName) => {
        const rejected = UNRESOLVED.exec(moduleName);
        if (rejected) return { error: new Error(unresolvedMessage(rejected[1]!, rejected[2]!)) };
        const code = this.files.get(moduleName);
        return code === undefined
          ? { error: new Error(`Cannot find "${moduleName}" in the bundle`) }
          : code;
      },
      (base, requested) => this.resolveImport(base, requested),
    );

    this.defineHostFunction("__uge_host_call", (idH, argsH) =>
      this.onHostCall(ctx.getNumber(idH!), ctx.getString(argsH!)),
    );
    this.defineHostFunction("__uge_host_log", (levelH, messageH) => {
      this.onLog(ctx.getString(levelH!), ctx.getString(messageH!));
      return undefined;
    });
    this.defineHostFunction("__uge_host_random", () => ctx.newNumber(Math.random()));
    const subGame = options.resolveSubGame ?? resolveSubGame;
    this.defineHostFunction("__uge_host_subgame", (typeH) =>
      this.reply(() => subGame(ctx.getString(typeH!))),
    );

    this.withDeadline(limits.loadTimeoutMs, () => {
      const result = ctx.evalCode(guestRuntime, "uge-guest-runtime.js");
      if (result.error) throw this.toError(result.error, "LOAD_FAILED");
      result.value.dispose();
      for (const [key, value] of Object.entries(options.globals ?? {})) {
        const set = ctx.evalCode(`globalThis[${JSON.stringify(key)}] = ${JSON.stringify(value)};`);
        if (set.error) throw this.toError(set.error, "LOAD_FAILED");
        set.value.dispose();
      }
    });
    this.callHandle = ctx.getProp(ctx.global, "__uge_call");
    this.exportHandle = ctx.getProp(ctx.global, "__uge_export");
    this.slotHandle = ctx.getProp(ctx.global, "__uge_slot");
    this.settleHandle = ctx.getProp(ctx.global, "__uge_settle");
  }

  /** サンドボックスを作る（WASM のインスタンスを 1 つ作り、SDK・zod を読み込む） */
  static async create(options: ExtensionSandboxOptions): Promise<ExtensionSandbox> {
    // undefined の項目は既定値のままにする
    const given = Object.entries(options.limits ?? {}).filter(([, v]) => v !== undefined);
    const limits: SandboxLimits = { ...DEFAULT_SANDBOX_LIMITS, ...Object.fromEntries(given) };
    const engine = options.engine ?? defaultEngine?.();
    if (!engine)
      throw new Error("[sandbox] No SandboxEngine (QuickJS and the guest runtime) is set");
    const [wasm, guestRuntime] = await Promise.all([
      newQuickJSWASMModuleFromVariant(engine.variant),
      engine.guestRuntime(),
    ]);
    const runtime = wasm.newRuntime();
    const ctx = runtime.newContext();
    try {
      return new ExtensionSandbox(runtime, ctx, options, limits, guestRuntime);
    } catch (err) {
      ctx.dispose();
      runtime.dispose();
      throw err;
    }
  }

  /**
   * バンドルの中のモジュール（ルートからの相対パス）を読み込み、default export の複製を { default } で返す。
   * 読み込み（トップレベルの await を含む）は同期的に終わらなければならない
   */
  importEntry(path: string): Promise<{ default: unknown }> {
    return new Promise((resolve) => {
      this.assertAlive();
      if (!this.files.has(path)) {
        throw new SandboxError("LOAD_FAILED", `[${this.name}] "${path}" is not in the bundle`);
      }
      const ctx = this.ctx;
      const boot = `import * as ns from ${JSON.stringify(`./${path}`)}; globalThis.__uge_entry = ns;`;
      this.withDeadline(this.limits.loadTimeoutMs, () => {
        const evaluated = ctx.evalCode(boot, `${this.bootCount++}-${BOOT_MODULE}`, {
          type: "module",
        });
        if (evaluated.error) throw this.toError(evaluated.error, "LOAD_FAILED");
        const promise = evaluated.value;
        try {
          this.runPendingJobs();
          const state = ctx.getPromiseState(promise);
          if (state.type === "rejected") throw this.toError(state.error, "LOAD_FAILED");
          if (state.type === "pending") {
            throw new SandboxError(
              "LOAD_FAILED",
              `[${this.name}] ${path} did not finish loading (it waits for something that never happens)`,
            );
          }
          if (!state.notAPromise) state.value.dispose();
        } finally {
          promise.dispose();
        }
      });
      const payload = this.withDeadline(this.limits.loadTimeoutMs, () => {
        const result = ctx.callFunction(this.exportHandle, ctx.undefined);
        if (result.error) throw this.toError(result.error, "LOAD_FAILED");
        const text = ctx.getString(result.value);
        result.value.dispose();
        return text;
      });
      resolve({ default: this.readPayload(payload) });
    });
  }

  /** サンドボックスを捨てる。以後の呼び出しは SandboxError（DISPOSED） */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.guestStubs.clear();
    this.hostFunctions.clear();
    try {
      this.callHandle.dispose();
      this.exportHandle.dispose();
      this.slotHandle.dispose();
      this.settleHandle.dispose();
      this.ctx.dispose();
      this.runtime.dispose();
    } catch {
      // サンドボックスの中に残った参照で QuickJS が後始末を拒むことがある。WASM のインスタンスごと捨てられるので構わない
    }
  }

  // --- ホスト → サンドボックス ---

  /** サンドボックスの関数（番号）を呼ぶ関数。同じ番号には同じ関数を返す */
  private guestStub = (id: number): AnyFn => {
    let stub = this.guestStubs.get(id);
    if (!stub) {
      stub = (...args: unknown[]) => this.callGuest(id, args);
      this.guestStubs.set(id, stub);
    }
    return stub;
  };

  private callGuest(id: number, args: unknown[]): unknown {
    this.assertAlive();
    const scoped: number[] = [];
    // 引数の関数（乱数・ヘルプの ctx）は、この呼び出しの間だけ使える
    const register = (fn: AnyFn, self: unknown) => {
      const hostId = this.nextHostId++;
      this.hostFunctions.set(hostId, { fn, self });
      scoped.push(hostId);
      return hostId;
    };
    let frozenMask = 0;
    try {
      const parts = args.map((arg, i) => {
        if (typeof arg !== "object" || arg === null) return encodeJson(arg, { register });
        const frozen = Object.isFrozen(arg);
        if (frozen && i < 31) frozenMask |= 1 << i;
        if (!isPlainData(arg)) return encodeJson(arg, { register });
        // 凍結された値は中身が変わらないので、JSON をオブジェクトごとに覚えておく
        let json = frozen ? this.frozenJson.get(arg) : undefined;
        if (json === undefined) {
          json = JSON.stringify(arg);
          if (frozen) this.frozenJson.set(arg, json);
        }
        return json.length >= SLOT_MIN_BYTES ? this.slotRef(json) : json;
      });
      const argsJson = `[${parts.join(",")}]`;
      const payload = this.withDeadline(this.limits.callTimeoutMs, () => {
        const ctx = this.ctx;
        const idH = ctx.newNumber(id);
        const argsH = ctx.newString(argsJson);
        const maskH = ctx.newNumber(frozenMask);
        const result = ctx.callFunction(this.callHandle, ctx.undefined, idH, argsH, maskH);
        idH.dispose();
        argsH.dispose();
        maskH.dispose();
        if (result.error) throw this.toError(result.error, "GUEST_ERROR");
        const text = ctx.getString(result.value);
        result.value.dispose();
        return text;
      });
      return this.readPayload(payload);
    } finally {
      for (const hostId of scoped) this.hostFunctions.delete(hostId);
    }
  }

  /**
   * 大きな引数をサンドボックスに覚えさせ、番号の参照（{ $uge: "slot", k }）を返す。同じ中身なら覚えた番号を使う
   * （覚えるのは直近の SLOT_COUNT 個。古いものから上書きする）
   */
  private slotRef(json: string): string {
    let k = this.slotByJson.get(json);
    if (k === undefined) {
      const slot = this.nextSlot;
      this.nextSlot = (slot + 1) % SLOT_COUNT;
      const evicted = this.slotJson[slot];
      if (evicted !== undefined) this.slotByJson.delete(evicted);
      // 覚えさせるのに失敗したら（サンドボックスの例外）番号を残さない
      this.slotJson[slot] = undefined;
      const payload = this.withDeadline(this.limits.callTimeoutMs, () => {
        const ctx = this.ctx;
        const kH = ctx.newNumber(slot);
        const jsonH = ctx.newString(json);
        const result = ctx.callFunction(this.slotHandle, ctx.undefined, kH, jsonH);
        kH.dispose();
        jsonH.dispose();
        if (result.error) throw this.toError(result.error, "GUEST_ERROR");
        const text = ctx.getString(result.value);
        result.value.dispose();
        return text;
      });
      this.readPayload(payload);
      this.slotJson[slot] = json;
      this.slotByJson.set(json, slot);
      k = slot;
    }
    return `{"${TAG}":"slot","k":${k}}`;
  }

  /** 一番外側の呼び出しで締切を決める（中でホストを呼び返し、またサンドボックスに入っても延ばさない） */
  private withDeadline<T>(timeoutMs: number, fn: () => T): T {
    const outermost = this.depth === 0;
    if (outermost) {
      this.deadline = Date.now() + timeoutMs;
      this.deadlineMs = timeoutMs;
      this.timedOut = false;
    }
    this.depth++;
    try {
      return fn();
    } finally {
      this.depth--;
      if (outermost) this.deadline = Infinity;
    }
  }

  private runPendingJobs(code: SandboxErrorCode = "LOAD_FAILED"): void {
    for (let i = 0; i < 1000; i++) {
      if (!this.runtime.hasPendingJob()) return;
      const result = this.runtime.executePendingJobs();
      if (result.error) throw this.toError(result.error, code);
    }
  }

  /**
   * サンドボックスの関数が返した Promise を、溜まった処理を進めて決着させ、ホストの Promise にする。
   * 待つもの（タイマー・通信）はサンドボックスに無いので、進めても決着しなければ失敗にする
   */
  private settleGuestPromise = (id: number): Promise<unknown> => {
    try {
      const payload = this.withDeadline(this.limits.callTimeoutMs, () => {
        this.runPendingJobs("GUEST_ERROR");
        const ctx = this.ctx;
        const idH = ctx.newNumber(id);
        const result = ctx.callFunction(this.settleHandle, ctx.undefined, idH);
        idH.dispose();
        if (result.error) throw this.toError(result.error, "GUEST_ERROR");
        const text = ctx.getString(result.value);
        result.value.dispose();
        return text;
      });
      if (payload === "p") {
        throw new SandboxError(
          "GUEST_ERROR",
          `[${this.name}] A promise did not settle (extensions cannot wait for timers or the network)`,
        );
      }
      return Promise.resolve(this.readPayload(payload));
    } catch (err) {
      return Promise.reject(err);
    }
  };

  /** サンドボックスが返した結果（"u" / "=" + JSON / "!" + JSON）を値にする。例外なら投げる */
  private readPayload(payload: string): unknown {
    if (payload === "u") return undefined;
    if (payload.startsWith("=")) {
      return decodeJson(payload.slice(1), this.guestStub, undefined, this.settleGuestPromise);
    }
    const e = JSON.parse(payload.slice(1)) as ThrownError;
    throw this.classify(e);
  }

  private toError(handle: QuickJSHandle, fallback: SandboxErrorCode): SandboxError {
    const dumped: unknown = this.ctx.dump(handle);
    handle.dispose();
    return this.classify(describeGuestError(dumped), fallback);
  }

  private classify(e: ThrownError, fallback: SandboxErrorCode = "GUEST_ERROR"): SandboxError {
    if (this.timedOut || (e.name === "InternalError" && e.message === "interrupted")) {
      return new SandboxError(
        "TIMEOUT",
        `[${this.name}] The call did not finish within ${this.deadlineMs} ms`,
      );
    }
    if (e.message === "out of memory" || /out of memory/i.test(e.message)) {
      return new SandboxError(
        "OUT_OF_MEMORY",
        `[${this.name}] The extension ran out of memory (limit ${this.limits.memoryBytes} bytes)`,
      );
    }
    const message = e.name && e.name !== "Error" ? `${e.name}: ${e.message}` : e.message;
    return new SandboxError(fallback, `[${this.name}] ${message}`, e.stack);
  }

  // --- サンドボックス → ホスト ---

  private defineHostFunction(
    name: string,
    impl: (...args: QuickJSHandle[]) => QuickJSHandle | undefined,
  ): void {
    const fn = this.ctx.newFunction(name, impl);
    this.ctx.setProp(this.ctx.global, name, fn);
    fn.dispose();
  }

  /** ホストの関数を呼んだ結果を返す（返す値の関数はずっと使える番号にする） */
  private reply(fn: () => unknown): QuickJSHandle {
    let payload: string;
    try {
      const result = fn();
      payload =
        result === undefined
          ? "u"
          : `=${encodeJson(result, { register: (f, self) => this.permanentId(f, self) })}`;
    } catch (err) {
      payload = errorPayload(err, false);
    }
    return this.ctx.newString(payload);
  }

  private onHostCall(id: number, argsJson: string): QuickJSHandle {
    const entry = this.hostFunctions.get(id);
    if (!entry) {
      return this.ctx.newString(
        errorPayload(new Error("This host callback is no longer available"), false),
      );
    }
    return this.reply(() => {
      const args = decodeJson(argsJson, this.guestStub) as unknown[];
      return entry.fn.apply(entry.self, args);
    });
  }

  private permanentId(fn: AnyFn, self: unknown): number {
    let bySelf = this.permanentIds.get(fn);
    if (!bySelf) this.permanentIds.set(fn, (bySelf = new Map()));
    const known = bySelf.get(self);
    if (known !== undefined) return known;
    const id = this.nextHostId++;
    bySelf.set(self, id);
    this.hostFunctions.set(id, { fn, self });
    return id;
  }

  private onLog(level: string, message: string): void {
    const now = Date.now();
    if (now - this.logWindowStart > LOG_WINDOW_MS) {
      this.logWindowStart = now;
      this.logLines = 0;
    }
    this.logLines++;
    if (this.logLines <= LOG_LINES_PER_WINDOW) this.log(level, message);
    else if (this.logLines === LOG_LINES_PER_WINDOW + 1) {
      this.log("warn", `Too many log lines; the rest are dropped for ${LOG_WINDOW_MS / 1000}s`);
    }
  }

  /** import の解決: バンドルの中の相対パスだけ。それ以外は印を付けた名前（読み込みで断る） */
  private resolveImport(base: string, requested: string): string {
    if (!requested.startsWith("./") && !requested.startsWith("../")) {
      return `${UNRESOLVED_PREFIX}package:${requested}`;
    }
    // 起動用のモジュール（BOOT_MODULE）はルートに居るものとして解決する
    const resolved = normalizePath(`${dirnameOf(base)}/${requested}`);
    if (resolved.startsWith("../") || resolved === ".." || resolved.startsWith("/")) {
      return `${UNRESOLVED_PREFIX}outside:${requested}`;
    }
    return resolved;
  }

  private assertAlive(): void {
    if (this.disposed)
      throw new SandboxError("DISPOSED", `[${this.name}] The sandbox was disposed`);
  }
}
