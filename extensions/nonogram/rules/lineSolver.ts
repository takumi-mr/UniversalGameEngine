// extensions/nonogram/rules/lineSolver.ts
//
// 1 列ずつ「どの置き方でも塗る / どの置き方でも塗らない」マスを決めていく解き方（ライン解法）。
// 人が推理で解く手順と同じで、これだけで最後まで解ける問題は、当て推量なしで解けて答えが 1 つに決まる。
// 問題（puzzles/）の検査と、おまかせ問題の生成（generator.ts）に使う。

import type { Clues } from "@engine/ext-nonogram/rules/clues";

/** 解きかけのマス: 1 = 塗る、0 = 塗らない、-1 = まだ分からない */
export type Knowledge = 1 | 0 | -1;

/**
 * 1 列について、今わかっているマスと矛盾しない置き方をすべて考え、
 * どの置き方でも同じになるマスを決めた列を返す。置き方が 1 つも無ければ null（矛盾）
 */
export function solveLine(clue: readonly number[], line: readonly Knowledge[]): Knowledge[] | null {
  const n = line.length;
  const k = clue.length;
  // fits[pos][j]: pos 以降に j 番目以降のブロックをすべて置けるか
  const fits: boolean[][] = Array.from({ length: n + 1 }, () =>
    new Array<boolean>(k + 1).fill(false),
  );
  // ブロック j を pos から置けるか（範囲・塗らないマスとの重なり・直後が塗るマスでない）
  const canBlock = (pos: number, j: number): boolean => {
    const len = clue[j]!;
    if (pos + len > n) return false;
    for (let i = pos; i < pos + len; i++) if (line[i] === 0) return false;
    return pos + len === n || line[pos + len] !== 1;
  };
  const after = (pos: number, j: number) => Math.min(pos + clue[j]! + 1, n);

  fits[n]![k] = true;
  for (let pos = n - 1; pos >= 0; pos--) {
    for (let j = k; j >= 0; j--) {
      const blank = line[pos] !== 1 && fits[pos + 1]![j]!;
      const block = j < k && canBlock(pos, j) && fits[after(pos, j)]![j + 1]!;
      fits[pos]![j] = blank || block;
    }
  }
  if (!fits[0]![0]) return null;

  // 先頭から、矛盾しない置き方でたどれる状態だけを進み、各マスが塗れるか・空けられるかを集める
  const reach: boolean[][] = Array.from({ length: n + 1 }, () =>
    new Array<boolean>(k + 1).fill(false),
  );
  const canFill = new Array<boolean>(n).fill(false);
  const canBlank = new Array<boolean>(n).fill(false);
  reach[0]![0] = true;
  for (let pos = 0; pos < n; pos++) {
    for (let j = 0; j <= k; j++) {
      if (!reach[pos]![j]) continue;
      if (line[pos] !== 1 && fits[pos + 1]![j]) {
        canBlank[pos] = true;
        reach[pos + 1]![j] = true;
      }
      if (j < k && canBlock(pos, j) && fits[after(pos, j)]![j + 1]) {
        const end = pos + clue[j]!;
        for (let i = pos; i < end; i++) canFill[i] = true;
        if (end < n) canBlank[end] = true;
        reach[after(pos, j)]![j + 1] = true;
      }
    }
  }
  return line.map((_, i) => (canFill[i] && !canBlank[i] ? 1 : !canFill[i] && canBlank[i] ? 0 : -1));
}

export interface SolveResult {
  /** 最後まで決まったか（= 答えが 1 つで、当て推量なしで解ける） */
  solved: boolean;
  /** 矛盾した（ヒントを満たす塗り方が無い） */
  contradiction: boolean;
  grid: Knowledge[][];
  /** 全部の列を見直した回数（多いほど手ごわい） */
  passes: number;
}

/** ライン解法だけで盤面を解く */
export function solveByLines(clues: Clues): SolveResult {
  const { width, height, rowClues, colClues } = clues;
  const grid: Knowledge[][] = Array.from({ length: height }, () =>
    new Array<Knowledge>(width).fill(-1),
  );
  let passes = 0;
  for (;;) {
    passes++;
    let changed = false;
    for (let r = 0; r < height; r++) {
      const next = solveLine(rowClues[r]!, grid[r]!);
      if (!next) return { solved: false, contradiction: true, grid, passes };
      next.forEach((v, c) => {
        if (grid[r]![c] !== v) {
          grid[r]![c] = v;
          changed = true;
        }
      });
    }
    for (let c = 0; c < width; c++) {
      const next = solveLine(
        colClues[c]!,
        grid.map((row) => row[c]!),
      );
      if (!next) return { solved: false, contradiction: true, grid, passes };
      next.forEach((v, r) => {
        if (grid[r]![c] !== v) {
          grid[r]![c] = v;
          changed = true;
        }
      });
    }
    if (!changed) break;
  }
  const solved = grid.every((row) => row.every((v) => v !== -1));
  return { solved, contradiction: false, grid, passes };
}
