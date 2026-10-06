// extensions/mahjong/ui/handOrder.test.ts
// 手牌の並び順の好み: 既定はサーバーと同じ並び、数牌の順番・字牌の位置・赤五の位置を変えられる、
// 保存した好みを読み戻せる、壊れた値は既定に戻す。
import { describe, it, expect, afterEach } from "bun:test";
import { sortTiles, type Tile } from "@engine/ext-mahjong/rules/MahjongTiles";
import {
  DEFAULT_HAND_ORDER,
  EMPTY_MANUAL_HAND,
  arrangeHand,
  moveTile,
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
    expect(
      sortHand(HAND, { auto: true, suits: ["s", "p", "m"], honors: "first", red: "after" }),
    ).toEqual(["1z", "4z", "7z", "3s", "5s", "6s", "1p", "5p", "0p", "2m", "5m", "0m", "9m"]);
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
    saveHandOrder({ auto: false, suits: ["p", "s", "m"], honors: "first", red: "after" });
    expect(loadHandOrder()).toEqual({
      auto: false,
      suits: ["p", "s", "m"],
      honors: "first",
      red: "after",
    });
  });

  it("壊れた値・知らない値は既定に戻す", () => {
    const data = fakeStorage();
    data.set("uge.mahjong.handOrder", "{not json");
    expect(loadHandOrder()).toEqual(DEFAULT_HAND_ORDER);
    data.set("uge.mahjong.handOrder", JSON.stringify({ suits: ["m", "m", "s"], honors: "x" }));
    expect(loadHandOrder()).toEqual(DEFAULT_HAND_ORDER);
  });
});

describe("手動の理牌（arrangeHand / moveTile）", () => {
  const deal: Tile[] = [
    "1m",
    "2m",
    "3m",
    "4p",
    "5p",
    "6p",
    "7s",
    "8s",
    "9s",
    "1z",
    "1z",
    "2z",
    "3z",
  ];

  it("配牌はサーバーの並びから始め、自摸牌は右端に離す", () => {
    const dealt = arrangeHand(EMPTY_MANUAL_HAND, deal);
    expect(dealt).toEqual({ order: deal, loose: false });
    const drawn = arrangeHand(dealt, [...deal, "5m"]);
    expect(drawn.order).toEqual([...deal, "5m"]);
    expect(drawn.loose).toBe(true);
  });

  it("並べた順を引き継ぐ。打牌で減っても順は変わらず、手の中から打つと自摸牌は手に入る", () => {
    // 字牌を左へ動かした手
    let hand = moveTile(arrangeHand(EMPTY_MANUAL_HAND, deal), 9, 0);
    expect(hand.order.slice(0, 2)).toEqual(["1z", "1m"]);
    // 5m を自摸 → 2m を打つ（サーバーの手は並び直しても良い）
    hand = arrangeHand(hand, [...deal, "5m"]);
    expect(hand.loose).toBe(true);
    const afterDiscard = [...deal.filter((t, i) => !(t === "2m" && i === 1)), "5m"].sort();
    hand = arrangeHand(hand, afterDiscard);
    expect(hand.order[0]).toBe("1z");
    expect(hand.order).not.toContain("2m");
    expect(hand.order[hand.order.length - 1]).toBe("5m");
    expect(hand.loose).toBe(false);
  });

  it("自摸牌を手の中へ動かすと離すのをやめる。他の牌を動かしても離したまま", () => {
    const drawn = arrangeHand(arrangeHand(EMPTY_MANUAL_HAND, deal), [...deal, "5m"]);
    const moved = moveTile(drawn, 0, 3);
    expect(moved.loose).toBe(true);
    expect(moved.order[moved.order.length - 1]).toBe("5m");
    const inserted = moveTile(drawn, 13, 4);
    expect(inserted.order[4]).toBe("5m");
    expect(inserted.loose).toBe(false);
  });

  it("同じ手牌の描き直しでは何も変えない", () => {
    const drawn = arrangeHand(arrangeHand(EMPTY_MANUAL_HAND, deal), [...deal, "5m"]);
    expect(arrangeHand(drawn, [...deal, "5m"])).toEqual(drawn);
  });
});
