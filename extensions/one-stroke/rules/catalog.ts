// extensions/one-stroke/rules/catalog.ts
//
// ステージ集（難易度とステージ）の形。ルール（OneStrokeRuleset）はステージ集を受け取って動くだけで、
// どんな難易度・ステージがあるかは知らない（中身は puzzles/catalog.ts）。
import type { GridSpec } from "./grid";

/** 難易度。おまかせステージはこの条件で作る */
export interface OneStrokeTier extends GridSpec {
  id: string;
}

/** 用意したステージ */
export interface OneStrokeStageDef {
  /** ステージ集の中で一意 */
  id: string;
  /** 難易度（OneStrokeTier.id） */
  tier: string;
  /** 盤の絵。"#" 通れない / "." 通る / "S" スタート（grid.ts の parseGrid） */
  rows: string[];
  /** 解の 1 つ（スタートからの "RRDL…"）。ヒントの手がかりにする（stages.test.ts が確かめる） */
  solution: string;
}

export interface OneStrokeCatalog {
  /** やさしい順 */
  tiers: OneStrokeTier[];
  /** 遊ぶ順 */
  stages: OneStrokeStageDef[];
}

/** おまかせステージの id（`random:<難易度>`） */
export const RANDOM_PREFIX = "random:";
export const randomStageId = (tierId: string) => `${RANDOM_PREFIX}${tierId}`;
