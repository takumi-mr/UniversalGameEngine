// extensions/twin-mirror/puzzles/generateStages.ts
//
// 組み込みステージ（stages.ts）を作るスクリプト: `bun extensions/twin-mirror/puzzles/generateStages.ts`
// 難易度ごとに固定シードで候補をたくさん作り、最短の解き方の中で「片方だけが動く手」（壁や相手で
// 止まって、2 つのコマの位置関係が変わる手）が多いものを選ぶ。鏡写しのままでは解けないステージほど面白い。
import { writeFileSync } from "node:fs";
import {
  formatStage,
  samePos,
  solve,
  step,
  type ParsedStage,
} from "@engine/ext-twin-mirror/rules/board";
import { tryGenerate } from "@engine/ext-twin-mirror/rules/generator";
import { TWIN_MIRROR_TIERS } from "@engine/ext-twin-mirror/puzzles/tiers";
import type { IGameRNG } from "@engine/sdk";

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
const CANDIDATES = 150;

interface Walk {
  /** A・B それぞれが実際に動いた手数 */
  movedA: number;
  movedB: number;
  /** 2 つとも動いた手 / 片方だけ動いた手 */
  both: number;
  single: number;
}

/** 最短の解き方をたどり、それぞれのコマが動いた手を数える */
function walk({ board, start, goals }: ParsedStage): Walk {
  const w: Walk = { movedA: 0, movedB: 0, both: 0, single: 0 };
  let pos = start;
  for (;;) {
    const found = solve(board, pos, goals);
    if (!found?.first) return w;
    const next = step(board, pos, found.first);
    const a = !samePos(next.a, pos.a);
    const b = !samePos(next.b, pos.b);
    if (a) w.movedA++;
    if (b) w.movedB++;
    if (a && b) w.both++;
    else w.single++;
    pos = next;
  }
}

/**
 * 面白さの目安: 2 つのコマがどちらもよく動き（片方が閉じ込められていない）、
 * そろって動く手と片方だけ動く手が混ざる（鏡写しのずれを作っては使う）ほど高い
 */
const score = (w: Walk) => Math.min(w.movedA, w.movedB) + 2 * Math.min(w.both, w.single);

const lines: string[] = [];
for (const tier of TWIN_MIRROR_TIERS) {
  const rng = seededRng(20261004 + tier.width);
  const count = COUNTS[tier.id]!;
  // 最短手数が難易度の範囲で少しずつ増えるように、ステージごとに目標の手数を決めて作る
  for (let i = 0; i < count; i++) {
    const par = Math.round(tier.minMoves + ((tier.maxMoves - tier.minMoves) * i) / (count - 1));
    let best: { stage: ParsedStage; walk: Walk } | undefined;
    for (let n = 0; n < CANDIDATES; n++) {
      const stage = tryGenerate({ ...tier, minMoves: par, maxMoves: par }, rng);
      if (!stage) continue;
      const w = walk(stage);
      if (!best || score(w) > score(best.walk)) best = { stage, walk: w };
    }
    if (!best) throw new Error(`no stage for ${tier.id} (${par} moves)`);
    const w = best.walk;
    lines.push(`  {`, `    id: "${tier.id}-${i + 1}",`, `    tier: "${tier.id}",`);
    lines.push(
      `    // 最短 ${par} 手（A ${w.movedA}・B ${w.movedB} マス、そろって ${w.both}・片方だけ ${w.single}）`,
      `    // prettier-ignore`,
      `    rows: [`,
    );
    for (const row of formatStage(best.stage)) lines.push(`      "${row}",`);
    lines.push(`    ],`, `  },`);
  }
}

const out = [
  "// extensions/twin-mirror/puzzles/stages.ts",
  "//",
  "// 組み込みステージ。generateStages.ts が作った（手で直してよい。最短手数は stages.test.ts が確かめる）。",
  'import type { TwinMirrorStageDef } from "@engine/ext-twin-mirror/rules/catalog";',
  "",
  "export const GENERATED_STAGES: TwinMirrorStageDef[] = [",
  ...lines,
  "];",
  "",
].join("\n");
writeFileSync(new URL("./stages.ts", import.meta.url), out);
console.log(`wrote ${lines.filter((l) => l.includes("id:")).length} stages`);
