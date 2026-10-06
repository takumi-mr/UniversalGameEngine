// extensions/mahjong/ui/handOrder.ts
//
// 自分の手牌の並べ方（理牌）の好み。プレイヤーごとにこのブラウザ（localStorage）に覚えるだけで、
// サーバーの手牌や他家には影響しない（打牌は牌の種類で指定するので、並べ替えても指し手は変わらない）。
// localStorage が使えない環境（プライベートウィンドウなど）では、その場の設定だけを使う。
import type { Tile } from "@engine/ext-mahjong/rules/MahjongTiles";

export type Suit = "m" | "p" | "s";

export interface HandOrder {
  /** 数牌の並び（萬子 m・筒子 p・索子 s の順番） */
  suits: [Suit, Suit, Suit];
  /** 字牌を左（first）と右（last）のどちらに置くか */
  honors: "first" | "last";
  /** 赤五を五の前（before）と後ろ（after）のどちらに置くか */
  red: "before" | "after";
}

/** 既定はサーバーの並び（萬子 → 筒子 → 索子 → 字牌、赤五は五の前）と同じ */
export const DEFAULT_HAND_ORDER: HandOrder = {
  suits: ["m", "p", "s"],
  honors: "last",
  red: "before",
};

/** 数牌の並びの選択肢（6 通り） */
export const SUIT_ORDERS: [Suit, Suit, Suit][] = [
  ["m", "p", "s"],
  ["m", "s", "p"],
  ["p", "m", "s"],
  ["p", "s", "m"],
  ["s", "m", "p"],
  ["s", "p", "m"],
];

const STORAGE_KEY = "uge.mahjong.handOrder";

const isSuitOrder = (value: unknown): value is [Suit, Suit, Suit] =>
  Array.isArray(value) && SUIT_ORDERS.some((order) => order.join("") === value.join(""));

/** 保存した好みを読む。壊れた値・古い形は既定に戻す */
export function loadHandOrder(): HandOrder {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_HAND_ORDER };
    const parsed = JSON.parse(raw) as Partial<Record<keyof HandOrder, unknown>>;
    return {
      suits: isSuitOrder(parsed.suits) ? parsed.suits : DEFAULT_HAND_ORDER.suits,
      honors: parsed.honors === "first" ? "first" : "last",
      red: parsed.red === "after" ? "after" : "before",
    };
  } catch {
    return { ...DEFAULT_HAND_ORDER };
  }
}

export function saveHandOrder(order: HandOrder) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(order));
  } catch {
    // 保存できなくても、その場の並びには使える
  }
}

/** 牌の並べる順の重み（小さいほど左） */
function rank(tile: Tile | "?", order: HandOrder): number {
  if (tile === "?") return 10_000;
  const suit = tile[1];
  const red = tile[0] === "0";
  const number = red ? 5 : Number(tile[0]);
  // 同じ五のうち赤五を前か後ろに置く
  const redOffset = red ? (order.red === "before" ? -0.5 : 0.5) : 0;
  if (suit === "z") return (order.honors === "first" ? 0 : 400) + number;
  const group = order.suits.indexOf(suit as Suit);
  return (order.honors === "first" ? 100 : 0) + group * 100 + number + redOffset;
}

/** 手牌を好みの順に並べる（元の配列は変えない） */
export function sortHand<T extends Tile | "?">(tiles: readonly T[], order: HandOrder): T[] {
  return [...tiles].sort((a, b) => rank(a, order) - rank(b, order));
}
