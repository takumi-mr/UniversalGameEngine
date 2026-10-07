import { describe, expect, it } from "vitest";
import { createOptionDefaults, filledCreateOptions, selectValues } from "@/games/createOptions";
import { getGameCatalogEntry, invalidCreateOptionKeys } from "@/games/registry";

describe("ルールの設定の入力欄", () => {
  it("初期値は各項目の既定値（真偽値は既定が無ければ false、他は未入力）", () => {
    expect(
      createOptionDefaults([
        { key: "size", field: { kind: "integer", min: 4, max: 16, default: 8 } },
        { key: "flag", field: { kind: "boolean" } },
        { key: "chips", field: { kind: "integer", min: 1, max: 1000 } },
      ]),
    ).toEqual({ size: 8, flag: false, chips: undefined });
  });

  it("候補の少ない整数と選択肢は選択式にする", () => {
    expect(selectValues({ kind: "integer", min: 4, max: 16, step: 2 })).toEqual([
      4, 6, 8, 10, 12, 14, 16,
    ]);
    expect(selectValues({ kind: "integer", min: 0, max: 100 })).toBeUndefined();
    expect(selectValues({ kind: "choice", choices: ["A", "B"] })).toEqual(["A", "B"]);
    expect(selectValues({ kind: "number", min: 0, max: 1 })).toBeUndefined();
  });

  it("未入力の項目は送らない", () => {
    expect(filledCreateOptions({ a: 1, b: undefined, c: false })).toEqual({ a: 1, c: false });
  });
});

describe("組み込みのゲームのルールの設定", () => {
  it("カタログに入力欄が載り、隠す項目は載らない", () => {
    expect(getGameCatalogEntry("reversi")?.createOptions).toEqual([
      { key: "size", field: { kind: "integer", min: 4, max: 16, step: 2, default: 8 } },
    ]);
    expect(getGameCatalogEntry("one_stroke")?.createOptions).toEqual([]);
  });

  it("サーバーが受け付けない値（範囲外・刻み違い・組み合わせ）を送る前に知らせる", () => {
    expect(invalidCreateOptionKeys("reversi", { size: 8 })).toEqual([]);
    expect(invalidCreateOptionKeys("reversi", { size: 9 })).toEqual(["size"]);
    // 地雷の数はマスの数より少なくないといけない
    expect(invalidCreateOptionKeys("minesweeper", { rows: 3, cols: 3, mineCount: 9 })).toEqual([
      "mineCount",
    ]);
    expect(invalidCreateOptionKeys("minesweeper", { rows: 3, cols: 3, mineCount: 8 })).toEqual([]);
  });
});
