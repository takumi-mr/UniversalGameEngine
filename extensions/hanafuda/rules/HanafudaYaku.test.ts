// extensions/hanafuda/rules/HanafudaYaku.test.ts
import { describe, expect, it } from "bun:test";
import { evaluateYaku, finalScore, yakuTotal } from "@engine/ext-hanafuda/rules/HanafudaYaku";

const ids = (cards: string[]) => evaluateYaku(cards).map((y) => `${y.id}:${y.points}`);

describe("evaluateYaku", () => {
  it("光の役: 五光・四光・雨四光・三光（柳を含む 3 枚は役にならない）", () => {
    expect(ids(["1a", "3a", "8a", "11a", "12a"])).toEqual(["goko:10"]);
    expect(ids(["1a", "3a", "8a", "12a"])).toEqual(["shiko:8"]);
    expect(ids(["1a", "3a", "11a", "12a"])).toEqual(["ame_shiko:7"]);
    expect(ids(["1a", "3a", "12a"])).toEqual(["sanko:5"]);
    expect(ids(["1a", "3a", "11a"])).toEqual([]);
  });

  it("花見で一杯・月見で一杯", () => {
    expect(ids(["3a", "9b"])).toEqual(["hanami:5"]);
    expect(ids(["3a", "8a", "9b"])).toEqual(["hanami:5", "tsukimi:5"]);
  });

  it("猪鹿蝶はタネが増えるごとに +1、タネ 5 枚の役とも重なる", () => {
    expect(ids(["6b", "7b", "10b"])).toEqual(["inoshikacho:5"]);
    expect(ids(["6b", "7b", "10b", "2b", "4b"])).toEqual(["inoshikacho:7", "tane:1"]);
  });

  it("赤短・青短・重複と、短冊の追加", () => {
    expect(ids(["1c", "2c", "3c"])).toEqual(["akatan:5"]);
    expect(ids(["6c", "9c", "10c", "4c"])).toEqual(["aotan:6"]);
    expect(ids(["1c", "2c", "3c", "6c", "9c", "10c"])).toEqual(["akatan_aotan:10", "tanzaku:2"]);
  });

  it("カスは 10 枚で 1 文、菊に盃もカスとして数える", () => {
    const plains = ["1d1", "1d2", "2d1", "2d2", "3d1", "3d2", "4d1", "4d2", "5d1"];
    expect(ids(plains)).toEqual([]);
    expect(ids([...plains, "9b"])).toEqual(["kasu:1"]);
    expect(ids([...plains, "5d2", "6d1"])).toEqual(["kasu:2"]);
  });

  it("合計と倍づけ（7 文以上で 2 倍、相手のこいこいで 2 倍）", () => {
    expect(yakuTotal(evaluateYaku(["3a", "8a", "9b"]))).toBe(10);
    expect(finalScore(6, false)).toBe(6);
    expect(finalScore(7, false)).toBe(14);
    expect(finalScore(6, true)).toBe(12);
    expect(finalScore(7, true)).toBe(28);
  });
});
