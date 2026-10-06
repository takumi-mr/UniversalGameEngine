// extensions/tsume-shogi/puzzles/generateStages.ts
//
// 組み込みの問題（stages.ts）を作るスクリプト: `bun extensions/tsume-shogi/puzzles/generateStages.ts`
// 難易度ごとに固定シードで玉の近くへ駒をばらまいた局面をたくさん作り、analyze.ts で
// 「ちょうど N 手で詰む・余詰なし・駒余りなし・作意に合駒なし」のものだけを残す。
// 残ったものを手ごわさ（初手の王手の数 + 捨て駒）で並べ、やさしいものから難しいものまで間をあけて選ぶ。
import { writeFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import {
  FU,
  GI,
  HI,
  KA,
  KE,
  KI,
  KY,
  OU,
  PIECE_TOTALS,
  RY,
  TO,
  UM,
  baseOf,
  emptyHand,
  isDeadSquare,
  isInCheck,
  toIndex,
  xOf,
  yOf,
  type Side,
} from "@engine/ext-tsume-shogi/rules/board";
import { formatSfen } from "@engine/ext-tsume-shogi/rules/notation";
import { analyze } from "@engine/ext-tsume-shogi/puzzles/analyze";
import { TSUME_TIERS } from "@engine/ext-tsume-shogi/puzzles/tiers";

/** 固定シードの乱数（mulberry32） */
function seededRng(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(items: readonly T[]) => items[int(0, items.length - 1)]!;
  return { next, int, pick };
}
type Rng = ReturnType<typeof seededRng>;

/** 難易度ごとの、ばらまく駒の数（盤上の攻め方・盤上の玉方・攻め方の持ち駒）と作る問題の数 */
const PLAN: Record<
  string,
  {
    attackers: [number, number];
    defenders: [number, number];
    hand: [number, number];
    count: number;
  }
> = {
  mate1: { attackers: [1, 2], defenders: [1, 3], hand: [0, 1], count: 12 },
  mate3: { attackers: [1, 2], defenders: [1, 3], hand: [1, 2], count: 12 },
  mate5: { attackers: [1, 3], defenders: [1, 3], hand: [1, 3], count: 10 },
  mate7: { attackers: [1, 3], defenders: [1, 4], hand: [2, 3], count: 8 },
};

const ATTACKER_PIECES = [FU, KY, KE, GI, KI, KI, KA, HI, TO, UM, RY, GI, KE];
const DEFENDER_PIECES = [FU, FU, KY, KE, GI, KI, KI, KA, HI];
const HAND_PIECES = [KI, KI, GI, GI, KE, KY, FU, KA, HI];

/** 玉の近く（dist マス以内）の空きマスを 1 つ選ぶ */
function nearSquare(rng: Rng, board: number[], king: number, dist: number): number | undefined {
  for (let tries = 0; tries < 30; tries++) {
    const x = xOf(king) + rng.int(-dist, dist);
    const y = yOf(king) + rng.int(-1, dist + 1);
    if (x < 0 || x > 8 || y < 0 || y > 8) continue;
    const i = toIndex(x, y);
    if (board[i] === 0) return i;
  }
  return undefined;
}

/** 玉の近くに駒をばらまいた局面（SFEN）。反則の形になったら undefined */
function randomPosition(rng: Rng, plan: (typeof PLAN)[string]): string | undefined {
  const board = Array<number>(81).fill(0);
  // 玉は 1〜4 筋の一・二段目あたり（詰将棋らしく右上に寄せる）
  const king = toIndex(rng.int(5, 8), rng.next() < 0.7 ? 0 : 1);
  board[king] = -OU;
  const used = emptyHand();
  const take = (type: number) => {
    const base = baseOf(type);
    if (used[base]! >= PIECE_TOTALS[base]!) return false;
    used[base]!++;
    return true;
  };
  const place = (side: Side, type: number, dist: number) => {
    const sq = nearSquare(rng, board, king, dist);
    if (sq === undefined || isDeadSquare(type, yOf(sq), side) || !take(type)) return false;
    // 二歩
    if (type === FU) {
      for (let y = 0; y < 9; y++) if (board[toIndex(xOf(sq), y)] === FU * side) return false;
    }
    board[sq] = type * side;
    return true;
  };
  for (let n = rng.int(...plan.defenders); n > 0; n--) {
    if (!place(-1, rng.pick(DEFENDER_PIECES), 2)) return undefined;
  }
  for (let n = rng.int(...plan.attackers); n > 0; n--) {
    if (!place(1, rng.pick(ATTACKER_PIECES), 3)) return undefined;
  }
  const hand = emptyHand();
  for (let n = rng.int(...plan.hand); n > 0; n--) {
    const type = rng.pick(HAND_PIECES);
    if (!take(type)) return undefined;
    hand[type]!++;
  }
  // はじめから王手がかかっている局面は詰将棋にならない
  if (isInCheck(board, -1)) return undefined;
  return formatSfen(board, hand);
}

/** 難易度ごとに試す局面の数（並列に分けて調べる） */
const ATTEMPTS: Record<string, number> = {
  mate1: 20_000,
  mate3: 40_000,
  mate5: 80_000,
  mate7: 200_000,
};
const SHARDS = 14;

interface Found {
  sfen: string;
  solution: string[];
  score: number;
}

/** 1 つの区画（シード）で局面を作って調べ、条件に合うものを返す */
function searchShard(tierId: string, shard: number, attempts: number): Found[] {
  const tier = TSUME_TIERS.find((t) => t.id === tierId)!;
  const plan = PLAN[tier.id]!;
  const rng = seededRng(20261006 + tier.moves * 1000 + shard);
  const seen = new Set<string>();
  const found: Found[] = [];
  for (let n = 0; n < attempts; n++) {
    const sfen = randomPosition(rng, plan);
    if (!sfen || seen.has(sfen)) continue;
    seen.add(sfen);
    const a = analyze(sfen, tier.moves, 300_000);
    if (a.exhausted || a.moves !== tier.moves) continue;
    if (!a.unique || !a.noLeftover || a.hasInterposition) continue;
    // 王手が 1 つしかないものはやさしすぎる
    if (a.firstChecks < 2) continue;
    found.push({ sfen, solution: a.solution, score: a.firstChecks + a.sacrifices * 4 });
  }
  return found;
}

if (!isMainThread) {
  const { tierId, shard, attempts } = workerData as {
    tierId: string;
    shard: number;
    attempts: number;
  };
  parentPort!.postMessage(searchShard(tierId, shard, attempts));
} else {
  const runShard = (tierId: string, shard: number, attempts: number) =>
    new Promise<Found[]>((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: { tierId, shard, attempts },
      });
      worker.once("message", (found: Found[]) => {
        resolve(found);
        void worker.terminate();
      });
      worker.once("error", reject);
    });

  const only = process.env.TSUME_ONLY;
  const lines: string[] = [];
  for (const tier of TSUME_TIERS.filter((t) => !only || t.id === only)) {
    const started = performance.now();
    const perShard = Math.ceil((Number(process.env.TSUME_ATTEMPTS) || ATTEMPTS[tier.id]!) / SHARDS);
    const shards = await Promise.all(
      Array.from({ length: SHARDS }, (_, i) => runShard(tier.id, i, perShard)),
    );
    // 区画の間の重複を除き、手ごわさ → SFEN の順に並べる（終わった順によらず同じ結果にする）
    const unique = new Map(shards.flat().map((f) => [f.sfen, f]));
    const found = [...unique.values()].sort(
      (a, b) => a.score - b.score || a.sfen.localeCompare(b.sfen),
    );
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`${tier.id}: ${found.length} found (${seconds}s)`);
    const count = Math.min(PLAN[tier.id]!.count, found.length);
    // 下位 15% 〜 いちばん手ごわいものの間から等間隔に選ぶ
    for (let i = 0; i < count; i++) {
      const at =
        count === 1 ? 0 : Math.round((0.15 + (0.85 * i) / (count - 1)) * (found.length - 1));
      const { sfen, solution, score } = found[at]!;
      lines.push(
        `  {`,
        `    id: "${tier.id}-${i + 1}",`,
        `    tier: "${tier.id}",`,
        `    // 手ごわさ ${score}`,
        `    sfen: "${sfen}",`,
        `    solution: [${solution.map((m) => `"${m}"`).join(", ")}],`,
        `  },`,
      );
    }
  }
  const out = [
    "// extensions/tsume-shogi/puzzles/stages.ts",
    "//",
    "// 組み込みの問題。generateStages.ts が作った（手で直してよい。ちょうどその手数で詰み、余詰が無いことは stages.test.ts が確かめる）。",
    'import type { TsumeStageDef } from "@engine/ext-tsume-shogi/rules/catalog";',
    "",
    "export const GENERATED_STAGES: TsumeStageDef[] = [",
    ...lines,
    "];",
    "",
  ].join("\n");
  writeFileSync(new URL("./stages.ts", import.meta.url), out);
  console.log(`wrote ${lines.filter((l) => l.includes("id:")).length} stages`);
}
