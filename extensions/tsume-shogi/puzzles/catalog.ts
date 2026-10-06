// extensions/tsume-shogi/puzzles/catalog.ts
//
// 組み込みの問題集。難易度（tiers.ts）と、入門の問題（intro.ts）・作った問題（stages.ts。generateStages.ts で作る）。
// 問題を足すときは stages.ts に書く（stages.test.ts が、ちょうどその手数で詰むこと・余詰が無いことを確かめる）。
import type { TsumeCatalog } from "@engine/ext-tsume-shogi/rules/catalog";
import { TSUME_TIERS } from "@engine/ext-tsume-shogi/puzzles/tiers";
import { INTRO_STAGES } from "@engine/ext-tsume-shogi/puzzles/intro";
import { GENERATED_STAGES } from "@engine/ext-tsume-shogi/puzzles/stages";

export const TSUME_CATALOG: TsumeCatalog = {
  tiers: TSUME_TIERS,
  stages: [...INTRO_STAGES, ...GENERATED_STAGES],
};
