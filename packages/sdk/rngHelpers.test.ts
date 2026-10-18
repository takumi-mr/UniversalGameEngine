import { describe, expect, it } from "bun:test";
import type { IGameRNG } from "@engine/sdk/IGameRNG";
import {
  chance,
  createWeightedTable,
  pickIndex,
  pickOne,
  sample,
  shuffled,
  shuffleInPlace,
  takeRandom,
  weightedChoice,
  weightedDrawMany,
} from "@engine/sdk/rngHelpers";

/** 決定論的な乱数（xorshift32）。呼ばれたメソッドと引数を記録する */
function recordingRng(seed = 1) {
  let x = seed >>> 0 || 1;
  const next = () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 2 ** 32;
  };
  const calls: string[] = [];
  const rng: IGameRNG = {
    nextFloat: () => {
      calls.push("float");
      return next();
    },
    nextInt: (min, max) => {
      calls.push(`int(${min},${max})`);
      return min + Math.floor(next() * (max - min + 1));
    },
  };
  return { rng, calls };
}

/** 決まった値を順に返す乱数 */
function scriptedRng(floats: number[], ints: number[] = []): IGameRNG {
  return {
    nextFloat: () => floats.shift() ?? 0,
    nextInt: () => ints.shift() ?? 0,
  };
}

// ここで固定している消費の仕方はリプレイの互換性そのもの。変えるならルールのメジャーを上げる変更になる
describe("消費の仕方（契約）", () => {
  it("chance は nextFloat を 1 回（確率 0 / 1 でも）", () => {
    const { rng, calls } = recordingRng();
    chance(rng, 0);
    chance(rng, 1);
    chance(rng, 0.3);
    expect(calls).toEqual(["float", "float", "float"]);
  });

  it("pickOne / pickIndex は nextInt(0, n - 1) を 1 回", () => {
    const { rng, calls } = recordingRng();
    pickOne(rng, ["a", "b", "c"]);
    pickIndex(rng, 1);
    expect(calls).toEqual(["int(0,2)", "int(0,0)"]);
  });

  it("takeRandom は nextInt(0, n - 1) を 1 回、sample は残りの数で min(count, n) 回", () => {
    const { rng, calls } = recordingRng();
    takeRandom(rng, [1, 2, 3]);
    sample(rng, [1, 2, 3, 4], 2);
    sample(rng, [1, 2], 5);
    sample(rng, [1, 2], 0);
    expect(calls).toEqual(["int(0,2)", "int(0,3)", "int(0,2)", "int(0,1)", "int(0,0)"]);
  });

  it("sample は素朴な「splice で抜き取る」繰り返しと同じ並びになる", () => {
    const items = Array.from({ length: 20 }, (_, i) => i);
    const a = recordingRng(9).rng;
    const b = recordingRng(9).rng;
    const pool = [...items];
    const naive: number[] = [];
    while (naive.length < 7 && pool.length > 0) {
      naive.push(pool.splice(a.nextInt(0, pool.length - 1), 1)[0]!);
    }
    expect(sample(b, items, 7)).toEqual(naive);
  });

  it("シャッフルは i = n - 1 .. 1 の順に nextInt(0, i)", () => {
    const { rng, calls } = recordingRng();
    shuffled(rng, [1, 2, 3, 4]);
    shuffled(rng, [1]);
    shuffled(rng, []);
    expect(calls).toEqual(["int(0,3)", "int(0,2)", "int(0,1)"]);
  });

  it("シャッフルは素朴なフィッシャー–イェーツと同じ並びになる", () => {
    const deck = Array.from({ length: 52 }, (_, i) => i);
    const a = recordingRng(42).rng;
    const b = recordingRng(42).rng;
    const naive = [...deck];
    for (let i = naive.length - 1; i > 0; i--) {
      const j = a.nextInt(0, i);
      [naive[i], naive[j]] = [naive[j]!, naive[i]!];
    }
    expect(shuffled(b, deck)).toEqual(naive);
  });

  it("整数の重みは nextInt(0, 合計 - 1) を 1 回、小数を含めば nextFloat を 1 回", () => {
    const { rng, calls } = recordingRng();
    weightedChoice(rng, ["a", "b"], [1, 9]);
    weightedChoice(rng, ["a", "b"], [0.25, 0.75]);
    createWeightedTable(["a", "b", "c"], [2, 0, 3]).pick(rng);
    expect(calls).toEqual(["int(0,9)", "float", "int(0,4)"]);
  });

  it("合計が 2^32 を超える整数の重みは nextFloat", () => {
    const { rng, calls } = recordingRng();
    weightedChoice(rng, ["a", "b"], [2 ** 32, 1]);
    expect(calls).toEqual(["float"]);
  });

  it("weightedDrawMany は 1 回分を count 回、各回独立", () => {
    const { rng, calls } = recordingRng();
    expect(weightedDrawMany(rng, ["a", "b"], [1, 1], 3)).toHaveLength(3);
    expect(weightedDrawMany(rng, ["a", "b"], [1, 1], 0)).toEqual([]);
    expect(calls).toEqual(["int(0,1)", "int(0,1)", "int(0,1)"]);
  });

  it("[4, 2] / [1, 9] は nextInt(0, 9) === 0 ? 4 : 2 と同じ", () => {
    const table = createWeightedTable([4, 2], [1, 9]);
    for (let r = 0; r <= 9; r++) {
      expect(table.pick(scriptedRng([], [r]))).toBe(r === 0 ? 4 : 2);
    }
  });
});

describe("重み付きの抽選", () => {
  it("累積の境界で正しい項目を選ぶ（重み 0 は選ばない）", () => {
    const table = createWeightedTable(["a", "zero", "b", "c"], [1, 0, 2, 3]);
    const at = (r: number) => table.pick(scriptedRng([], [r]));
    expect([0, 1, 2, 3, 4, 5].map(at)).toEqual(["a", "b", "b", "c", "c", "c"]);
  });

  it("小数の重みの境界と、丸めで合計に届いたときは重みが正の最後の項目", () => {
    const table = createWeightedTable(["a", "b", "zero"], [0.5, 0.5, 0]);
    const at = (f: number) => table.pick(scriptedRng([f]));
    expect(at(0)).toBe("a");
    expect(at(0.4999)).toBe("a");
    expect(at(0.5)).toBe("b");
    expect(at(1)).toBe("b");
  });

  it("線形の weightedChoice と二分探索の表が同じ結果になる", () => {
    const items = ["a", "b", "c", "d", "e"];
    const weights = [0.1, 0, 2.5, 1.2, 0.7];
    const table = createWeightedTable(items, weights);
    const a = recordingRng(7).rng;
    const b = recordingRng(7).rng;
    for (let i = 0; i < 200; i++) expect(weightedChoice(a, items, weights)).toBe(table.pick(b));
  });

  it("分布が重みに従う", () => {
    const { rng } = recordingRng(123);
    const counts = { a: 0, b: 0, c: 0 };
    for (const k of weightedDrawMany(rng, ["a", "b", "c"] as const, [1, 2, 7], 20000)) counts[k]++;
    expect(counts.a / 20000).toBeCloseTo(0.1, 1);
    expect(counts.b / 20000).toBeCloseTo(0.2, 1);
    expect(counts.c / 20000).toBeCloseTo(0.7, 1);
  });

  it("表は作ったときの項目の写しを持つ", () => {
    const items = ["a", "b"];
    const table = createWeightedTable(items, [1, 1]);
    items[0] = "x";
    expect(table.items).toEqual(["a", "b"]);
    expect(table.totalWeight).toBe(2);
  });
});

describe("重複なしの抽選", () => {
  it("takeRandom は選んだ値を配列から取り除く", () => {
    const arr = ["a", "b", "c"];
    const taken = takeRandom(scriptedRng([], [1]), arr);
    expect(taken).toBe("b");
    expect(arr).toEqual(["a", "c"]);
  });

  it("sample は重複せず、元の配列を変えず、足りなければ全部を返す", () => {
    const { rng } = recordingRng(5);
    const items = [1, 2, 3, 4, 5, 6];
    const picked = sample(rng, items, 4);
    expect(new Set(picked).size).toBe(4);
    expect(picked.every((x) => items.includes(x))).toBe(true);
    expect(items).toEqual([1, 2, 3, 4, 5, 6]);
    expect(sample(rng, items, 10).sort()).toEqual(items);
    expect(sample(rng, [], 3)).toEqual([]);
  });
});

describe("壊れた引数は RangeError", () => {
  const { rng } = recordingRng();
  it.each([
    ["長さが違う", () => weightedChoice(rng, ["a"], [1, 2])],
    ["空", () => weightedChoice(rng, [], [])],
    ["負の重み", () => weightedChoice(rng, ["a", "b"], [1, -1])],
    ["NaN の重み", () => weightedChoice(rng, ["a"], [Number.NaN])],
    ["無限大の重み", () => weightedChoice(rng, ["a"], [Infinity])],
    ["合計 0", () => weightedChoice(rng, ["a", "b"], [0, 0])],
    ["count が負", () => weightedDrawMany(rng, ["a"], [1], -1)],
    ["count が小数", () => weightedDrawMany(rng, ["a"], [1], 1.5)],
    ["確率が 1 超", () => chance(rng, 1.1)],
    ["確率が NaN", () => chance(rng, Number.NaN)],
    ["空の配列から 1 つ", () => pickOne(rng, [])],
    ["長さ 0", () => pickIndex(rng, 0)],
    ["空の配列から抜き取る", () => takeRandom(rng, [])],
    ["sample の count が負", () => sample(rng, [1], -1)],
    ["sample の count が小数", () => sample(rng, [1], 0.5)],
  ])("%s", (_, run) => {
    expect(run).toThrow(RangeError);
  });

  it("shuffleInPlace は同じ配列を返す", () => {
    const arr = [1, 2, 3];
    expect(shuffleInPlace(rng, arr)).toBe(arr);
    expect([...arr].sort()).toEqual([1, 2, 3]);
  });
});
