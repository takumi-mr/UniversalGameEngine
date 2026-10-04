// extensions/nonogram/rules/clues.ts
//
// ノノグラムの盤面の表し方と、ヒント（数字）の計算。
// 盤面は 1 行 1 文字列: "#" = 塗る、"x" = 塗らない印（バツ）、"." = まだ何もしていない。
// 正解の絵（puzzles/）は "#" と "." だけで書く。

export const FILLED = "#";
export const CROSSED = "x";
export const EMPTY = ".";
export type CellMark = typeof FILLED | typeof CROSSED | typeof EMPTY;

/** 1 列（行または列）の、つながった塗りマスの長さの並び。何も塗らない列は [] */
export function lineClue(line: readonly string[] | string): number[] {
  const clue: number[] = [];
  let run = 0;
  for (const cell of line) {
    if (cell === FILLED) {
      run++;
    } else if (run > 0) {
      clue.push(run);
      run = 0;
    }
  }
  if (run > 0) clue.push(run);
  return clue;
}

/** 盤面の i 列目（上から下へ）の文字列 */
export function column(rows: readonly string[], col: number): string {
  return rows.map((row) => row[col] ?? EMPTY).join("");
}

export interface Clues {
  width: number;
  height: number;
  rowClues: number[][];
  colClues: number[][];
}

/** 絵（"#" が塗るマス）からヒントを作る */
export function cluesOf(picture: readonly string[]): Clues {
  const height = picture.length;
  const width = picture[0]?.length ?? 0;
  return {
    width,
    height,
    rowClues: picture.map((row) => lineClue(row)),
    colClues: Array.from({ length: width }, (_, c) => lineClue(column(picture, c))),
  };
}

const sameClue = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((n, i) => n === b[i]);

/** その列の塗りマスがヒントどおりか */
export function lineSatisfies(line: string, clue: readonly number[]): boolean {
  return sameClue(lineClue(line), clue);
}

/** 盤面の塗りマスが、すべての行・列のヒントどおりか（= 解けた。印は関係ない） */
export function isSolved(grid: readonly string[], clues: Clues): boolean {
  return (
    clues.rowClues.every((clue, r) => lineSatisfies(grid[r] ?? "", clue)) &&
    clues.colClues.every((clue, c) => lineSatisfies(column(grid, c), clue))
  );
}

/** 何もしていない盤面 */
export function emptyGrid(width: number, height: number): string[] {
  return Array.from({ length: height }, () => EMPTY.repeat(width));
}
