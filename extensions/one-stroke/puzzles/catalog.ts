// extensions/one-stroke/puzzles/catalog.ts
//
// 組み込みのステージ集。難易度（tiers.ts）と、最初の手作りの 2 面 + 生成したステージ（stages.ts）。
// ステージを足すときは stages.ts（generateStages.ts で作り直せる）か、ここに手で書く
// （stages.test.ts が、解けること・盤が難易度の大きさであることを確かめる）。
import type { OneStrokeCatalog, OneStrokeStageDef } from "@engine/ext-one-stroke/rules/catalog";
import { ONE_STROKE_TIERS } from "@engine/ext-one-stroke/puzzles/tiers";
import { GENERATED_STAGES } from "@engine/ext-one-stroke/puzzles/stages";

/** はじめの 2 面（小さい盤で、線の引き方を覚える） */
const INTRO_STAGES: OneStrokeStageDef[] = [
  {
    id: "intro-1",
    tier: "easy",
    // prettier-ignore
    rows: [
      "S..",
      ".#.",
      "...",
    ],
    solution: "DDRRUUL",
  },
  {
    id: "intro-2",
    tier: "easy",
    // prettier-ignore
    rows: [
      "....",
      ".#..",
      "....",
      "S...",
    ],
    solution: "UUURRRDLDLDRRU",
  },
];

export const ONE_STROKE_CATALOG: OneStrokeCatalog = {
  tiers: ONE_STROKE_TIERS,
  stages: [...INTRO_STAGES, ...GENERATED_STAGES],
};
