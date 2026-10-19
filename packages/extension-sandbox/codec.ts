// packages/extension-sandbox/codec.ts
//
// サンドボックス（QuickJS）とホストの間で値を受け渡す形式。両側（ホストの sandbox.ts と、QuickJS の中の guest/runtime.ts）で使う。
//
// 値は JSON の文字列で渡す（オブジェクトの参照は渡らず、いつも複製になる）。JSON にならないものは印を付けたオブジェクト
// （キー "$uge"）にする:
//   { $uge: "fn", id, props? }  向こう側の関数（id で呼ぶ）。props は関数に付いた項目（OptionValidator の field など）
//   { $uge: "undef" }           undefined（配列・オブジェクトの中でも残す）
//   { $uge: "schema", id }      actionSchema（zod など）。中身は渡さず safeParse だけを向こう側で呼ぶ
//   { $uge: "schemaFn", id }    状態から actionSchema を返す関数（(state) => schema）
//   { $uge: "esc", tag, v }     もともと "$uge" というキーを持っていたオブジェクト（tag がその値）
//   { $uge: "slot", k }         サンドボックスが覚えている引数（大きな状態を同じ中身で何度も渡すときの省略。sandbox.ts）
//
// クラスのインスタンス（メソッドがプロトタイプにある・private フィールドを使うルールセット・乱数）は、
// プロトタイプのメソッドも関数として渡し、呼ぶときの this を元のインスタンスにする。
// 循環した参照は undefined にする（ゲームの定義・状態は木なので、循環は渡す必要の無いもの）。
// このファイルは実行時の依存を持たない（QuickJS の中では Node の API も DOM も無い）。

export const TAG = "$uge";

/** 関数を向こう側から呼べるように登録し、番号を返す。self は呼ぶときの this */
export type RegisterFunction = (fn: (...args: unknown[]) => unknown, self: unknown) => number;

/** 向こう側の関数（番号）を呼ぶ関数を作る */
export type MakeStub = (id: number) => (...args: unknown[]) => unknown;

/** safeParse の結果を、受け渡せる形（エラーはメッセージだけ）にする */
export type ParseResult =
  | { success: true; data: unknown }
  | { success: false; error: { message: string } };

interface SchemaLike {
  safeParse(input: unknown): { success: boolean; data?: unknown; error?: { message?: unknown } };
}

function toParseResult(result: ReturnType<SchemaLike["safeParse"]>): ParseResult {
  return result.success
    ? { success: true, data: result.data }
    : { success: false, error: { message: String(result.error?.message ?? "Invalid action") } };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** ルールセットらしいオブジェクト（actionSchema を特別に渡す相手） */
const isRulesetLike = (holder: unknown): boolean =>
  isRecord(holder) && typeof holder.reduce === "function";

/** JSON と同じく中身を渡さない組み込みのオブジェクト（JSON.stringify と同じく {} にする） */
function isOpaqueBuiltin(value: object): boolean {
  return (
    value instanceof Map ||
    value instanceof Set ||
    value instanceof WeakMap ||
    value instanceof WeakSet ||
    value instanceof Promise ||
    value instanceof RegExp ||
    value instanceof Error
  );
}

/** 渡す項目の名前。プレーンなオブジェクトは自分の列挙できる項目、クラスのインスタンスはプロトタイプのメソッドも */
function propertyKeys(value: object): string[] {
  const keys = Object.keys(value);
  let proto: unknown = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null || Array.isArray(value)) return keys;
  const seen = new Set(keys);
  while (proto && proto !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === "constructor" || seen.has(name)) continue;
      const desc = Object.getOwnPropertyDescriptor(proto, name);
      if (desc && typeof desc.value === "function") {
        seen.add(name);
        keys.push(name);
      }
    }
    proto = Object.getPrototypeOf(proto);
  }
  return keys;
}

export interface EncodeOptions {
  register: RegisterFunction;
  /** 循環した参照を見つけたとき（undefined にして続ける） */
  onCycle?: (path: string) => void;
}

/**
 * 値を JSON にできる木にする（関数は register で番号にする）。JSON.stringify と同じく toJSON（Date など）を使い、
 * bigint・symbol は undefined、NaN・Infinity は JSON.stringify で null になる
 */
export function encodeValue(value: unknown, options: EncodeOptions): unknown {
  const stack = new Set<object>();

  const encodeSchema = (schema: unknown, holder: object): unknown => {
    if (typeof schema === "function") {
      const fn = (state: unknown, input: unknown) =>
        toParseResult((schema as (s: unknown) => SchemaLike).call(holder, state).safeParse(input));
      return {
        [TAG]: "schemaFn",
        id: options.register(fn as (...a: unknown[]) => unknown, holder),
      };
    }
    if (isRecord(schema) && typeof schema.safeParse === "function") {
      const s = schema as unknown as SchemaLike;
      const fn = (input: unknown) => toParseResult(s.safeParse(input));
      return { [TAG]: "schema", id: options.register(fn as (...a: unknown[]) => unknown, s) };
    }
    return walk(schema, holder, "actionSchema");
  };

  const walk = (v: unknown, holder: unknown, path: string): unknown => {
    if (v === undefined) return { [TAG]: "undef" };
    if (v === null || typeof v === "string" || typeof v === "boolean" || typeof v === "number") {
      return v;
    }
    if (typeof v === "bigint" || typeof v === "symbol") return { [TAG]: "undef" };
    if (typeof v === "function") {
      const fn = v as (...args: unknown[]) => unknown;
      const tree: Record<string, unknown> = { [TAG]: "fn", id: options.register(fn, holder) };
      const keys = Object.keys(fn);
      if (keys.length > 0) tree.props = walkObject(fn, keys, path);
      return tree;
    }
    const obj = v as object & { toJSON?: (key: string) => unknown };
    if (typeof obj.toJSON === "function") return walk(obj.toJSON(path), holder, path);
    if (isOpaqueBuiltin(obj)) return {};
    if (stack.has(obj)) {
      options.onCycle?.(path);
      return { [TAG]: "undef" };
    }
    stack.add(obj);
    try {
      if (Array.isArray(obj)) return obj.map((item, i) => walk(item, obj, `${path}[${i}]`));
      const out = walkObject(obj, propertyKeys(obj), path);
      if (Object.hasOwn(out, TAG)) {
        const tag = out[TAG];
        delete out[TAG];
        return { [TAG]: "esc", tag, v: out };
      }
      return out;
    } finally {
      stack.delete(obj);
    }
  };

  const walkObject = (obj: object, keys: string[], path: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      const item: unknown = (obj as Record<string, unknown>)[key];
      out[key] =
        key === "actionSchema" && isRulesetLike(obj)
          ? encodeSchema(item, obj)
          : walk(item, obj, `${path}.${key}`);
    }
    return out;
  };

  return walk(value, undefined, "$");
}

const MAX_PLAIN_DEPTH = 256;

/**
 * JSON.stringify だけでそのまま渡せる値か（関数・クラスのインスタンス・配列の中の undefined・印のキーを含まない）。
 * 状態・アクションはたいていこれなので、encodeValue の木を作らずに済ませる（オブジェクトの undefined の項目は
 * JSON.stringify と同じく落ちる）
 */
export function isPlainData(value: unknown, depth = 0): boolean {
  if (value === null) return true;
  const t = typeof value;
  if (t === "string" || t === "boolean") return true;
  if (t === "number") return Number.isFinite(value);
  if (t !== "object" || depth > MAX_PLAIN_DEPTH) return false;
  if (Array.isArray(value)) {
    for (const item of value) if (!isPlainData(item, depth + 1)) return false;
    return true;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key === TAG) return false;
    const item = record[key];
    if (item !== undefined && !isPlainData(item, depth + 1)) return false;
  }
  return true;
}

/** encodeValue の木を JSON の文字列にする */
export function encodeJson(value: unknown, options: EncodeOptions): string {
  return JSON.stringify(encodeValue(value, options));
}

/** 印の付いたものを含むかもしれない JSON か（含まなければ JSON.parse だけで済む） */
export const mayContainTags = (json: string): boolean => json.includes(`"${TAG}"`);

/**
 * encodeJson の文字列を値に戻す（向こう側の関数は makeStub で呼べる関数にする）。
 * resolveSlot は覚えている引数（"slot"）を引く（サンドボックスの中だけ）
 */
export function decodeJson(
  json: string,
  makeStub: MakeStub,
  resolveSlot?: (k: number) => unknown,
  settlePromise?: (id: number) => unknown,
): unknown {
  if (!mayContainTags(json)) return JSON.parse(json);
  return JSON.parse(json, function (_key, v: unknown) {
    if (!isRecord(v) || !Object.hasOwn(v, TAG)) return v;
    switch (v[TAG]) {
      case "undef":
        return undefined;
      case "fn": {
        const stub = makeStub(v.id as number);
        if (isRecord(v.props)) Object.assign(stub, v.props);
        return stub;
      }
      case "schema": {
        const parse = makeStub(v.id as number);
        return { safeParse: (input: unknown) => parse(input) };
      }
      case "schemaFn": {
        const parse = makeStub(v.id as number);
        return (state: unknown) => ({ safeParse: (input: unknown) => parse(state, input) });
      }
      case "slot":
        return resolveSlot ? resolveSlot(v.k as number) : v;
      case "promise":
        return settlePromise ? settlePromise(v.id as number) : v;
      case "esc": {
        const inner = v.v as Record<string, unknown>;
        inner[TAG] = v.tag;
        return inner;
      }
      default:
        return v;
    }
  });
}

/**
 * 呼び出しの結果の受け渡し。先頭の 1 文字で種類を表す:
 *   "u"          undefined
 *   "=" + JSON   値
 *   "!" + JSON   例外（{ name, message, stack }）
 */
export interface ThrownError {
  name: string;
  message: string;
  stack?: string;
}

/** 例外を受け渡す形にする。withStack が false なら stack を渡さない（ホストのファイルの場所をサンドボックスに見せない） */
export function errorPayload(err: unknown, withStack = true): string {
  const e: ThrownError =
    err instanceof Error
      ? { name: err.name, message: err.message, ...(withStack ? { stack: err.stack } : {}) }
      : { name: "Error", message: String(err) };
  return `!${JSON.stringify(e)}`;
}
