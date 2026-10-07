import { describe, expect, it } from "bun:test";
import {
  applyCreateOptionsSchema,
  booleanOption,
  booleanOptionWith,
  integerOption,
  numberOption,
  oneOfOption,
  stringOption,
  visibleCreateOptions,
  withOptionField,
} from "@engine/sdk/options";

describe("作成時オプションの部品", () => {
  it("integerOption は範囲と刻みを確かめ、入力欄の形を持つ", () => {
    const even = integerOption(4, 16, { default: 8, step: 2 });
    expect([even(4), even(8), even(16)]).toEqual([4, 8, 16]);
    expect([even(5), even(2), even(18), even(8.5), even("8")]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(even.field).toEqual({ kind: "integer", min: 4, max: 16, step: 2, default: 8 });
  });

  it("numberOption の step は入力欄の刻みで、検証には使わない", () => {
    const komi = numberOption(0, 100, { default: 6.5, step: 0.5 });
    expect(komi(6.3)).toBe(6.3);
    expect(komi(Number.NaN)).toBeUndefined();
    expect(komi.field).toMatchObject({ kind: "number", step: 0.5, default: 6.5 });
  });

  it("booleanOption はそのまま検証関数に使え、既定値つきは booleanOptionWith", () => {
    expect([booleanOption(true), booleanOption(false), booleanOption(1)]).toEqual([
      true,
      false,
      undefined,
    ]);
    expect(booleanOption.field).toEqual({ kind: "boolean" });
    // 設定のオブジェクトを値として送られても通さない
    expect(booleanOption({ default: true })).toBeUndefined();
    expect(booleanOptionWith({ default: true }).field).toEqual({ kind: "boolean", default: true });
  });

  it("oneOfOption は文字列と数の選択肢を受け付ける", () => {
    const target = oneOfOption([256, 2048] as const, { default: 2048 });
    expect([target(2048), target("2048"), target(100)]).toEqual([2048, undefined, undefined]);
    expect(oneOfOption(["A", "B"])("B")).toBe("B");
    expect(target.field).toEqual({ kind: "choice", choices: [256, 2048], default: 2048 });
  });

  it("stringOption は空と長すぎる文字列を通さない", () => {
    const name = stringOption(3);
    expect([name("abc"), name(""), name("abcd")]).toEqual(["abc", undefined, undefined]);
  });

  it("visibleCreateOptions は入力欄を持ち hidden でない項目だけを書いた順に返す", () => {
    const schema = {
      size: integerOption(1, 9),
      stage: oneOfOption(["a"], { hidden: true }),
      custom: (v: unknown) => v,
      flag: booleanOption,
      described: withOptionField((v) => v, { kind: "string", maxLength: 5 }),
    };
    expect(visibleCreateOptions(schema).map((o) => o.key)).toEqual(["size", "flag", "described"]);
  });
});

describe("applyCreateOptionsSchema", () => {
  const schema = { rows: integerOption(1, 10), cols: integerOption(1, 10) };

  it("許可していないキー・検証を通らない値・プロトタイプのキーを落とす", () => {
    expect(
      applyCreateOptionsSchema(schema, { rows: 3, cols: 99, serverSeed: "x", constructor: 1 }),
    ).toEqual({ options: { rows: 3 }, dropped: ["cols", "serverSeed", "constructor"] });
  });

  it("キーをまたぐ制約で落としたキーも返す", () => {
    const refine = (o: Record<string, unknown>) => {
      const { cols: _cols, ...rest } = o;
      return rest;
    };
    expect(applyCreateOptionsSchema(schema, { rows: 3, cols: 4 }, refine)).toEqual({
      options: { rows: 3 },
      dropped: ["cols"],
    });
  });
});
