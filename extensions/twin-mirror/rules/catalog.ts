// extensions/twin-mirror/rules/catalog.ts
//
// ステージ集（難易度とステージ）の形。ルール（TwinMirrorRuleset）はステージ集を受け取って動くだけで、
// どんな難易度・ステージがあるかは知らない（中身は puzzles/catalog.ts）。
import type { StageSpec } from "@engine/ext-twin-mirror/rules/generator";

/** 難易度。おまかせステージはこの条件で作る */
export interface TwinMirrorTier extends StageSpec {
  id: string;
}

/** 用意したステージ */
export interface TwinMirrorStageDef {
  /** ステージ集の中で一意 */
  id: string;
  /** 難易度（TwinMirrorTier.id） */
  tier: string;
  /** 盤の絵。"#" 壁 / "." 床 / "A" "B" コマ / "a" "b" それぞれのゴール（board.ts の parseStage） */
  rows: string[];
}

export interface TwinMirrorCatalog {
  /** やさしい順 */
  tiers: TwinMirrorTier[];
  /** 遊ぶ順 */
  stages: TwinMirrorStageDef[];
}

/** おまかせステージの id（`random:<難易度>`） */
export const RANDOM_PREFIX = "random:";
export const randomStageId = (tierId: string) => `${RANDOM_PREFIX}${tierId}`;
