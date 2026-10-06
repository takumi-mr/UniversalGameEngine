// extensions/mahjong/ui/handOrder.test.ts
// 手牌の並び順の好み: 既定はサーバーと同じ並び、数牌の順番・字牌の位置・赤五の位置を変えられる、
// 保存した好みを読み戻せる、壊れた値は既定に戻す。
import { describe, it, expect, afterEach } from "bun:test";
import { sortTiles, type Tile } from "@engine/ext-mahjong/rules/MahjongTiles";
import {
  DEFAULT_HAND_ORDER,
  loadHandOrder,
  saveHandOrder,
  sortHand,
} from "@engine/ext-mahjong/ui/handOrder";

const HAND: Tile[] = ["7z", "5s", "0m", "1p", "9m", "5m", "1z", "3s", "5p", "0p", "2m", "6s", "4z"];

/** localStorage の代わり（bun には無い） */
function fakeStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
  (globalThis as unknown as { localStorage: typeof storage }).localStorage = storage;
  return data;
}

afterEach(() => {
  delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
});

describe("sortHand", () => {
  it("既定はサーバーの並び（萬子 → 筒子 → 索子 → 字牌、赤五は五の前）と同じ", () => {
    expect(sortHand(HAND, DEFAULT_HAND_ORDER)).toEqual(sortTiles(HAND));
  });

  it("数牌の順番・字牌の位置・赤五の位置を変えられる", () => {
    expect(sortHand(HAND, { suits: ["s", "p", "m"], honors: "first", red: "after" })).toEqual([
      "1z",
      "4z",
      "7z",
      "3s",
      "5s",
      "6s",
      "1p",
      "5p",
      "0p",
      "2m",
      "5m",
      "0m",
      "9m",
    ]);
  });

  it("見えない牌（?）は右端に寄せる", () => {
    expect(sortHand(["?", "1m", "?"], DEFAULT_HAND_ORDER)).toEqual(["1m", "?", "?"]);
  });
});

describe("loadHandOrder / saveHandOrder", () => {
  it("localStorage が無ければ既定", () => {
    expect(loadHandOrder()).toEqual(DEFAULT_HAND_ORDER);
  });

  it("保存した好みを読み戻せる", () => {
    fakeStorage();
    saveHandOrder({ suits: ["p", "s", "m"], honors: "first", red: "after" });
    expect(loadHandOrder()).toEqual({ suits: ["p", "s", "m"], honors: "first", red: "after" });
  });

  it("壊れた値・知らない値は既定に戻す", () => {
    const data = fakeStorage();
    data.set("uge.mahjong.handOrder", "{not json");
    expect(loadHandOrder()).toEqual(DEFAULT_HAND_ORDER);
    data.set("uge.mahjong.handOrder", JSON.stringify({ suits: ["m", "m", "s"], honors: "x" }));
    expect(loadHandOrder()).toEqual(DEFAULT_HAND_ORDER);
  });
});
