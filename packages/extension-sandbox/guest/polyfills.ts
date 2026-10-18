// packages/extension-sandbox/guest/polyfills.ts
//
// QuickJS（サンドボックス）に無いもののうち、ルールが使うものを足す。runtime.ts が最初に import するので、
// SDK・zod・バンドルより先に動く。ホストの関数（__uge_host_*）もここで取り込んでグローバルから消す。

const g = globalThis as Record<string, unknown>;

/** ホストが置いた関数（sandbox.ts）。バンドルからは見えないよう、取り込んでからグローバルから消す */
export const hostApi = {
  call: g.__uge_host_call as (id: number, argsJson: string) => string,
  log: g.__uge_host_log as (level: string, message: string) => void,
  random: g.__uge_host_random as () => number,
  subGame: g.__uge_host_subgame as (type: string) => string,
};
delete g.__uge_host_call;
delete g.__uge_host_log;
delete g.__uge_host_random;
delete g.__uge_host_subgame;

// Math.random はホストのものを呼ぶ（適合性テストはホストの Math.random を見張って「使った」ことを見つける）
Math.random = () => hostApi.random();

const MAX_LOG_LENGTH = 2000;

function format(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

const log =
  (level: string) =>
  (...args: unknown[]): void => {
    const message = args.map(format).join(" ");
    hostApi.log(
      level,
      message.length > MAX_LOG_LENGTH ? `${message.slice(0, MAX_LOG_LENGTH)}…` : message,
    );
  };

g.console = {
  log: log("log"),
  info: log("info"),
  debug: log("debug"),
  warn: log("warn"),
  error: log("error"),
};

class DataCloneError extends Error {
  constructor(what: string) {
    super(`${what} could not be cloned`);
    this.name = "DataCloneError";
  }
}

function clone(value: unknown, seen: Map<object, unknown>): unknown {
  if (value === null || typeof value !== "object") {
    if (typeof value === "function" || typeof value === "symbol") {
      throw new DataCloneError(typeof value);
    }
    return value;
  }
  const known = seen.get(value);
  if (known !== undefined) return known;
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof Map) {
    const out = new Map();
    seen.set(value, out);
    for (const [k, v] of value) out.set(clone(k, seen), clone(v, seen));
    return out;
  }
  if (value instanceof Set) {
    const out = new Set();
    seen.set(value, out);
    for (const v of value) out.add(clone(v, seen));
    return out;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (let i = 0; i < value.length; i++) out[i] = clone(value[i], seen);
    return out;
  }
  const out: Record<string, unknown> = {};
  seen.set(value, out);
  for (const key of Object.keys(value)) {
    out[key] = clone((value as Record<string, unknown>)[key], seen);
  }
  return out;
}

if (typeof g.structuredClone !== "function") {
  g.structuredClone = (value: unknown) => clone(value, new Map());
}
