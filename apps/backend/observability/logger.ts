// apps/backend/observability/logger.ts
//
// ログの書式をそろえる。LOG_FORMAT=json なら console.* を 1 行 1 件の JSON に差し替える（ログ基盤に集めて検索できるように）。
//   {"time":"…","level":"info","msg":"…","instance":"…", ...fields}
// 既存のコードは console.log / console.error のまま使える。項目つきで残したいもの（アクセスログ・監査ログ）は logEvent を使う。
// 既定（text）は今までどおり人が読む書式で出す。
import { LOG_FORMAT } from "@engine/backend/config";
import { INSTANCE_ID } from "@engine/backend/network/io";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

// 差し替える前の console（JSON にした行を書き出すのに使う）
const original = {
  debug: console.debug.bind(console),
  info: console.info.bind(console),
  log: console.log.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
};

const toSerializable = (value: unknown): unknown =>
  value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value;

const formatArg = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

/** JSON の 1 行を作る（テスト用に export） */
export function formatJsonLine(level: LogLevel, msg: string, fields: LogFields = {}): string {
  const entry: LogFields = { time: new Date().toISOString(), level, msg, instance: INSTANCE_ID };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && !(key in entry)) entry[key] = toSerializable(value);
  }
  try {
    return JSON.stringify(entry);
  } catch {
    // 循環参照などで書けないときも、メッセージだけは残す
    return JSON.stringify({ time: entry.time, level, msg, instance: INSTANCE_ID });
  }
}

const writer = (level: LogLevel) =>
  level === "error" ? original.error : level === "warn" ? original.warn : original.log;

/** 項目つきのログ。json ならそのまま 1 行に、text なら `msg key=value ...` で出す */
export function logEvent(level: LogLevel, msg: string, fields: LogFields = {}): void {
  if (LOG_FORMAT === "json") {
    writer(level)(formatJsonLine(level, msg, fields));
    return;
  }
  const pairs = Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${formatArg(value)}`);
  writer(level)([msg, ...pairs].join(" "));
}

/** console の引数を JSON の 1 行にする。Error は err に入れる（スタックを残す） */
function patched(level: LogLevel) {
  return (...args: unknown[]): void => {
    const err = args.find((a): a is Error => a instanceof Error);
    const msg = args
      .filter((a) => a !== err)
      .map(formatArg)
      .join(" ");
    writer(level)(formatJsonLine(level, msg || (err?.message ?? ""), err ? { err } : {}));
  };
}

let installed = false;

/** LOG_FORMAT=json のとき console.* を差し替える（server.ts の最初に一度呼ぶ） */
export function installStructuredLogging(): void {
  if (installed || LOG_FORMAT !== "json") return;
  installed = true;
  console.debug = patched("debug");
  console.info = patched("info");
  console.log = patched("info");
  console.warn = patched("warn");
  console.error = patched("error");
}
