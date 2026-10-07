// packages/sdk/options.ts
//
// 部屋作成時にクライアントから受け取る options の検証部品。
// options は getInitialState にそのまま渡るので、ホストは許可リスト方式で「ゲームが公開しているキーだけ」を
// 型と範囲を確かめて通す。ゲームは GameDefinition.createOptions にキーごとの検証関数を書く。
// 無検査で通すと、盤サイズに巨大な値を入れてメモリを食い潰す、点数や席を決める、といったことができてしまう。
//
// 部品（integerOption など）が作る検証関数は、入力欄の形（field: 種類・範囲・既定値）も持つ。
// ホストの部屋作成画面はこれを読んで入力欄を出す（文言は `games.<type>.options.<key>`）。
// field を持たない検証関数（自作の関数）・hidden の項目は画面に出さず、検証にだけ使う。

/** 入力欄の形。種類ごとの範囲・選択肢と既定値（既定値はルールセットが options を省いたときの値と合わせる） */
export type CreateOptionField =
  | { kind: "integer"; min: number; max: number; step?: number; default?: number }
  | { kind: "number"; min: number; max: number; step?: number; default?: number }
  | { kind: "boolean"; default?: boolean }
  | { kind: "choice"; choices: readonly (string | number)[]; default?: string | number }
  | { kind: "string"; maxLength: number; default?: string };

/** 部品に渡す入力欄の設定 */
export interface OptionFieldMeta<T> {
  /** 既定値（入力欄の初期値。ルールセットが options を省いたときの値と合わせる） */
  default?: T;
  /** 部屋作成画面に出さない（ステージの選択など、盤面の中で選ぶもの・クライアントが用意するもの） */
  hidden?: boolean;
}

/** 値を検証して通す値を返す。undefined を返すとそのキーは捨てられる */
export interface OptionValidator {
  (value: unknown): unknown;
  /** 入力欄の形（部品で作った検証関数だけが持つ） */
  readonly field?: CreateOptionField;
  /** 部屋作成画面に出さない */
  readonly hidden?: boolean;
}

/** キー → 検証関数。ここに無いキーは捨てられる */
export type CreateOptionsSchema = Record<string, OptionValidator>;

/** 検証関数に入力欄の形を付ける（自作の検証関数を画面に出したいとき） */
export function withOptionField(
  validate: (value: unknown) => unknown,
  field: CreateOptionField,
  meta: { hidden?: boolean } = {},
): OptionValidator {
  return Object.assign((v: unknown) => validate(v), {
    field,
    ...(meta.hidden ? { hidden: true } : {}),
  });
}

const isInteger = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** min 以上 max 以下の整数。step を渡すと min から step 刻みの値だけを通す（例: 偶数の盤サイズ） */
export const integerOption = (
  min: number,
  max: number,
  meta: OptionFieldMeta<number> & { step?: number } = {},
): OptionValidator => {
  const step = meta.step ?? 1;
  return withOptionField(
    (v) => (isInteger(v) && v >= min && v <= max && (v - min) % step === 0 ? v : undefined),
    { kind: "integer", min, max, ...(meta.step ? { step } : {}), default: meta.default },
    meta,
  );
};

/** min 以上 max 以下の有限の数（step は入力欄の刻みで、検証には使わない） */
export const numberOption = (
  min: number,
  max: number,
  meta: OptionFieldMeta<number> & { step?: number } = {},
): OptionValidator =>
  withOptionField(
    (v) => (isFiniteNumber(v) && v >= min && v <= max ? v : undefined),
    { kind: "number", min, max, ...(meta.step ? { step: meta.step } : {}), default: meta.default },
    meta,
  );

const checkBoolean = (v: unknown): unknown => (typeof v === "boolean" ? v : undefined);

/** 真偽値（入力欄の既定は false） */
export const booleanOption: OptionValidator = withOptionField(checkBoolean, { kind: "boolean" });

/** 真偽値（既定値・hidden を指定する。例: `booleanOptionWith({ default: true })`） */
export const booleanOptionWith = (meta: OptionFieldMeta<boolean>): OptionValidator =>
  withOptionField(checkBoolean, { kind: "boolean", default: meta.default }, meta);

/** choices のどれか（文字列か数） */
export const oneOfOption = <T extends string | number>(
  choices: readonly T[],
  meta: OptionFieldMeta<T> = {},
): OptionValidator =>
  withOptionField(
    (v) =>
      (typeof v === "string" || typeof v === "number") && choices.includes(v as T) ? v : undefined,
    { kind: "choice", choices, default: meta.default },
    meta,
  );

/** 1 文字以上 maxLength 文字以下の文字列 */
export const stringOption = (
  maxLength: number,
  meta: OptionFieldMeta<string> = {},
): OptionValidator =>
  withOptionField(
    (v) => (typeof v === "string" && v.length > 0 && v.length <= maxLength ? v : undefined),
    { kind: "string", maxLength, default: meta.default },
    meta,
  );

/** 部屋作成画面に出す項目（field を持ち、hidden でないもの）。schema の並び順 */
export function visibleCreateOptions(
  schema: CreateOptionsSchema | undefined,
): { key: string; field: CreateOptionField }[] {
  return Object.entries(schema ?? {}).flatMap(([key, validate]) =>
    validate.field && !validate.hidden ? [{ key, field: validate.field }] : [],
  );
}

/**
 * options を schema の許可するキーだけに絞り、キーをまたぐ制約（refine）をかける。
 * サーバーの検疫と、部屋作成画面の入力チェック（送る前に落ちる項目を知らせる）が同じ判定を使う
 * @returns 通した options と、落としたキー
 */
export function applyCreateOptionsSchema(
  schema: CreateOptionsSchema,
  raw: Record<string, unknown>,
  refine?: (options: Record<string, unknown>) => Record<string, unknown>,
): { options: Record<string, unknown>; dropped: string[] } {
  let options: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(raw)) {
    // Object.hasOwn: "constructor" などのプロトタイプのキーを検証関数と取り違えない
    const validate = Object.hasOwn(schema, key) ? schema[key] : undefined;
    const accepted = validate ? validate(value) : undefined;
    if (accepted === undefined) dropped.push(key);
    else options[key] = accepted;
  }
  if (refine) {
    const refined = refine(options);
    for (const key of Object.keys(options)) if (!(key in refined)) dropped.push(key);
    options = refined;
  }
  return { options, dropped };
}
