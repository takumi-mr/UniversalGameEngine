// extensions/one-stroke/puzzles/tiers.ts
//
// 難易度: 盤の大きさと、通れないマスの割合。おまかせステージと組み込みステージの生成に使う。
import type { OneStrokeTier } from "@engine/ext-one-stroke/rules/catalog";

export const ONE_STROKE_TIERS: OneStrokeTier[] = [
  { id: "easy", width: 5, height: 5, blockRatio: 0.12 },
  { id: "normal", width: 6, height: 6, blockRatio: 0.12 },
  { id: "hard", width: 7, height: 7, blockRatio: 0.12 },
  { id: "expert", width: 9, height: 9, blockRatio: 0.12 },
];
