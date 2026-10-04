// extensions/twin-mirror/puzzles/catalog.ts
//
// 組み込みのステージ集。難易度（tiers.ts）と、最初の手作りの 2 面 + 生成したステージ（stages.ts）。
// ステージを足すときは stages.ts（generateStages.ts で作り直せる）か、ここに手で書く
// （stages.test.ts が、解けること・最短手数が難易度の範囲に入ることを確かめる）。
import type { TwinMirrorCatalog, TwinMirrorStageDef } from "@engine/ext-twin-mirror/rules/catalog";
import { TWIN_MIRROR_TIERS } from "@engine/ext-twin-mirror/puzzles/tiers";
import { GENERATED_STAGES } from "@engine/ext-twin-mirror/puzzles/stages";

/** はじめの 2 面: 鏡写しの動きと、壁でずらすことを覚える */
const INTRO_STAGES: TwinMirrorStageDef[] = [
  {
    id: "intro-1",
    tier: "easy",
    // 下 3 回で並んで降り、左で A は左へ・B は右へ開く（最短 4 手）
    // prettier-ignore
    rows: [
      ".....",
      ".A.B.",
      ".....",
      ".....",
      "a...b",
    ],
  },
  {
    id: "intro-2",
    tier: "easy",
    // 左で A だけ動き（B は壁で止まる）、間が 1 マス広がる。あとは下 3 回（最短 4 手）
    // prettier-ignore
    rows: [
      ".....",
      ".A.B#",
      ".....",
      ".....",
      "a..b.",
    ],
  },
];

export const TWIN_MIRROR_CATALOG: TwinMirrorCatalog = {
  tiers: TWIN_MIRROR_TIERS,
  stages: [...INTRO_STAGES, ...GENERATED_STAGES],
};
