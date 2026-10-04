// extensions/twin-mirror/puzzles/tiers.ts
//
// 難易度: 盤の大きさ・壁の割合・最短手数の範囲。おまかせステージと組み込みステージの生成に使う。
import type { TwinMirrorTier } from "@engine/ext-twin-mirror/rules/catalog";

export const TWIN_MIRROR_TIERS: TwinMirrorTier[] = [
  { id: "easy", width: 5, height: 5, density: 0.25, minMoves: 4, maxMoves: 8 },
  { id: "normal", width: 6, height: 6, density: 0.25, minMoves: 9, maxMoves: 14 },
  { id: "hard", width: 7, height: 7, density: 0.3, minMoves: 15, maxMoves: 21 },
  { id: "expert", width: 9, height: 9, density: 0.3, minMoves: 22, maxMoves: 30 },
];
