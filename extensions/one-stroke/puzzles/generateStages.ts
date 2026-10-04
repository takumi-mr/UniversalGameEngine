// extensions/one-stroke/puzzles/generateStages.ts
//
// 組み込みステージ（stages.ts）を作るスクリプト: `bun extensions/one-stroke/puzzles/generateStages.ts`
// 難易度ごとに固定シードで候補をたくさん作り、手ごわさ（grid.ts の trapScore）で並べて、
// やさしいものから難しいものまで間をあけて選ぶ（難易度の中で少しずつ難しくなる）。
// 大きい盤は手ごわさが上限に張り付くので、並びは生成した順のまま。
import { writeFileSync } from "node:fs";
import type { IGameRNG } from "@engine/sdk";
import {
  formatGrid,
  movesOf,
  trapScore,
  tryGenerate,
  type Grid,
} from "@engine/ext-one-stroke/rules/grid";
import { ONE_STROKE_TIERS } from "@engine/ext-one-stroke/puzzles/tiers";

/** 固定シードの乱数（mulberry32）。拡張機能はエンジンの実装を import しないので、ここで持つ */
function seededRng(seed: number): IGameRNG {
  let s = seed >>> 0;
  const nextFloat = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { nextFloat, nextInt: (min, max) => min + Math.floor(nextFloat() * (max - min + 1)) };
}

const COUNTS: Record<string, number> = { easy: 8, normal: 8, hard: 8, expert: 6 };
const CANDIDATES = 120;

const lines: string[] = [];
for (const tier of ONE_STROKE_TIERS) {
  const rng = seededRng(20261004 + tier.width);
  const candidates: { grid: Grid; solution: number[]; score: number }[] = [];
  while (candidates.length < CANDIDATES) {
    const made = tryGenerate(tier, rng);
    if (made) candidates.push({ ...made, score: trapScore(made.grid, rng, 5, 20_000) });
  }
  candidates.sort((a, b) => a.score - b.score);
  const count = COUNTS[tier.id]!;
  // 下位 20% 〜 上位 5% の間から等間隔に選ぶ
  for (let i = 0; i < count; i++) {
    const at = Math.round((0.2 + (0.75 * i) / (count - 1)) * (CANDIDATES - 1));
    const { grid, solution, score } = candidates[at]!;
    lines.push(`  {`, `    id: "${tier.id}-${i + 1}",`, `    tier: "${tier.id}",`);
    lines.push(`    // 手ごわさ ${Math.round(score)}`, `    // prettier-ignore`, `    rows: [`);
    for (const row of formatGrid(grid)) lines.push(`      "${row}",`);
    lines.push(`    ],`, `    solution: "${movesOf(grid, solution)}",`, `  },`);
  }
}

const out = [
  "// extensions/one-stroke/puzzles/stages.ts",
  "//",
  "// 組み込みステージ。generateStages.ts が作った（手で直してよい。解けることは stages.test.ts が確かめる）。",
  'import type { OneStrokeStageDef } from "@engine/ext-one-stroke/rules/catalog";',
  "",
  "export const GENERATED_STAGES: OneStrokeStageDef[] = [",
  ...lines,
  "];",
  "",
].join("\n");
writeFileSync(new URL("./stages.ts", import.meta.url), out);
console.log(`wrote ${lines.filter((l) => l.includes("id:")).length} stages`);
