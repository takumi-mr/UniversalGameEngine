// packages/sdk/options.ts
//
// 部屋作成時にクライアントから受け取る options の検証部品。
// options は getInitialState にそのまま渡るので、ホストは許可リスト方式で「ゲームが公開しているキーだけ」を
// 型と範囲を確かめて通す。ゲームは GameDefinition.createOptions にキーごとの検証関数を書く。
// 無検査で通すと、盤サイズに巨大な値を入れてメモリを食い潰す、点数や席を決める、といったことができてしまう。

/** 値を検証して通す値を返す。undefined を返すとそのキーは捨てられる */
export type OptionValidator = (value: unknown) => unknown;

/** キー → 検証関数。ここに無いキーは捨てられる */
export type CreateOptionsSchema = Record<string, OptionValidator>;

const isInteger = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** min 以上 max 以下の整数 */
export const integerOption =
  (min: number, max: number): OptionValidator =>
  (v) =>
    isInteger(v) && v >= min && v <= max ? v : undefined;

/** min 以上 max 以下の有限の数 */
export const numberOption =
  (min: number, max: number): OptionValidator =>
  (v) =>
    isFiniteNumber(v) && v >= min && v <= max ? v : undefined;

/** 真偽値 */
export const booleanOption: OptionValidator = (v) => (typeof v === "boolean" ? v : undefined);

/** choices のどれかの文字列 */
export const oneOfOption =
  (choices: readonly string[]): OptionValidator =>
  (v) =>
    typeof v === "string" && choices.includes(v) ? v : undefined;

/** 1 文字以上 maxLength 文字以下の文字列 */
export const stringOption =
  (maxLength: number): OptionValidator =>
  (v) =>
    typeof v === "string" && v.length > 0 && v.length <= maxLength ? v : undefined;
