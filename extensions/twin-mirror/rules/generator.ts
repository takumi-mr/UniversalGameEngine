// extensions/twin-mirror/rules/generator.ts
//
// ステージの生成。壁とコマを乱数で置き、開始位置から幅優先でたどって、最短手数が範囲に入る局面を
// ゴールにする（= 必ず解けて、最短手数がちょうど分かる）。おまかせ問題と、組み込みのステージ作り
// （puzzles/generateStages.ts）が使う。
import type { IGameRNG } from "@engine/sdk";
import {
  explore,
  isFloor,
  samePos,
  type Board,
  type Pair,
  type ParsedStage,
  type Pos,
} from "@engine/ext-twin-mirror/rules/board";

export interface StageSpec {
  width: number;
  height: number;
  /** 壁の割合（0〜1） */
  density: number;
  /** 最短手数の範囲 */
  minMoves: number;
  maxMoves: number;
}

/** 1 つの盤で試す回数の上限。超えたら最短手数の下限を緩める */
const ATTEMPTS = 60;

function randomFloor(board: Board, rng: IGameRNG, avoid: Pos[]): Pos | undefined {
  const cells: Pos[] = [];
  for (let row = 0; row < board.height; row++) {
    for (let col = 0; col < board.width; col++) {
      const p = { row, col };
      if (isFloor(board, p) && !avoid.some((q) => samePos(p, q))) cells.push(p);
    }
  }
  return cells.length ? cells[rng.nextInt(0, cells.length - 1)] : undefined;
}

/** 1 回の試行。条件に合うステージができなければ undefined */
export function tryGenerate(spec: StageSpec, rng: IGameRNG): ParsedStage | undefined {
  const { width, height } = spec;
  const walls = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => (rng.nextFloat() < spec.density ? "#" : ".")).join(""),
  );
  const board: Board = { width, height, walls };
  const a = randomFloor(board, rng, []);
  const b = a && randomFloor(board, rng, [a]);
  if (!a || !b) return undefined;
  const start: Pair = { a, b };

  // 範囲内でいちばん深い局面（コマもゴールも開始のマスと重ならないもの）を集める
  let best: Pair[] = [];
  let bestDepth = -1;
  explore(board, start, (pair, depth) => {
    if (depth > spec.maxMoves) return true;
    if (depth < spec.minMoves) return false;
    const overlaps = [pair.a, pair.b].some((p) => samePos(p, start.a) || samePos(p, start.b));
    if (overlaps) return false;
    if (depth > bestDepth) {
      best = [];
      bestDepth = depth;
    }
    best.push(pair);
    return false;
  });
  if (!best.length) return undefined;
  return { board, start, goals: best[rng.nextInt(0, best.length - 1)]! };
}

/** 条件に合うステージを作る。見つからなければ最短手数の下限を緩めて作り直す（必ず終わる） */
export function generateStage(spec: StageSpec, rng: IGameRNG): ParsedStage {
  for (let minMoves = spec.minMoves; ; minMoves = Math.max(1, minMoves - 1)) {
    for (let i = 0; i < ATTEMPTS; i++) {
      const stage = tryGenerate({ ...spec, minMoves }, rng);
      if (stage) return stage;
    }
    // 壁の無い盤なら 1 手以上かかるゴールは必ずある
    if (minMoves === 1) {
      const stage = tryGenerate({ ...spec, density: 0, minMoves }, rng);
      if (stage) return stage;
    }
  }
}
