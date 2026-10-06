// extensions/tsume-shogi/puzzles/tiers.ts
//
// 難易度: 何手で詰むか（1 手詰 〜 7 手詰）。組み込みの問題（stages.ts）はこの手数ちょうどで詰む。
import type { TsumeTier } from "@engine/ext-tsume-shogi/rules/catalog";

export const TSUME_TIERS: TsumeTier[] = [
  { id: "mate1", moves: 1 },
  { id: "mate3", moves: 3 },
  { id: "mate5", moves: 5 },
  { id: "mate7", moves: 7 },
];
