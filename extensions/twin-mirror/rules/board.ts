// extensions/twin-mirror/rules/board.ts
//
// ふたご鏡の盤と動き。ルールセット・最短手数の探索・おまかせ生成・画面が同じ実装を使う。
//
// - 盤は 1 行 1 文字列で "#" が壁、"." が床。盤の外も壁と同じ
// - 入力は上下左右のどれか 1 つ。コマ A はその向きへ、コマ B は左右を入れ替えた向き（鏡写し）へ、同時に 1 マス進む
// - 壁に向かうコマはその場に止まる（もう一方は進める）
// - コマ同士は重なれず、すれ違えない（同じマスへ進む・入れ替わる動きは 2 つとも止まる。止まったコマのマスへは進めない）

export type Direction = "up" | "down" | "left" | "right";
export const DIRECTIONS: readonly Direction[] = ["up", "down", "left", "right"];

export interface Pos {
  row: number;
  col: number;
}

export interface Board {
  width: number;
  height: number;
  /** 1 行 1 文字列。"#" 壁 / "." 床 */
  walls: string[];
}

/** 2 つのコマの位置 */
export interface Pair {
  a: Pos;
  b: Pos;
}

const DELTA: Record<Direction, Pos> = {
  up: { row: -1, col: 0 },
  down: { row: 1, col: 0 },
  left: { row: 0, col: -1 },
  right: { row: 0, col: 1 },
};

/** B が進む向き（左右だけ入れ替える） */
export function mirror(dir: Direction): Direction {
  return dir === "left" ? "right" : dir === "right" ? "left" : dir;
}

export const samePos = (p: Pos, q: Pos) => p.row === q.row && p.col === q.col;

export function isFloor(board: Board, { row, col }: Pos): boolean {
  return (
    row >= 0 &&
    row < board.height &&
    col >= 0 &&
    col < board.width &&
    board.walls[row]![col] === "."
  );
}

/** 1 つのコマが dir へ進もうとした先（壁なら元の位置） */
function target(board: Board, p: Pos, dir: Direction): Pos {
  const next = { row: p.row + DELTA[dir].row, col: p.col + DELTA[dir].col };
  return isFloor(board, next) ? next : p;
}

/** 1 手動かした後の位置 */
export function step(board: Board, { a, b }: Pair, dir: Direction): Pair {
  let ta = target(board, a, dir);
  let tb = target(board, b, mirror(dir));
  // 同じマスへ進む・入れ替わる（すれ違う）なら 2 つとも止まる
  if (samePos(ta, tb) || (samePos(ta, b) && samePos(tb, a))) return { a, b };
  // 止まっている相手のマスへは進めない
  if (samePos(ta, b) && samePos(tb, b)) ta = a;
  if (samePos(tb, a) && samePos(ta, a)) tb = b;
  return { a: ta, b: tb };
}

export const isSolved = (pair: Pair, goals: Pair) =>
  samePos(pair.a, goals.a) && samePos(pair.b, goals.b);

// --- 探索（盤は小さいので、2 つのコマの位置の組を幅優先でたどる） ---

const key = (board: Board, { a, b }: Pair) =>
  (a.row * board.width + a.col) * board.width * board.height + b.row * board.width + b.col;

/** 開始位置から各局面への最短手数を幅優先で求める。visit は局面ごとに 1 回（近い順）呼ばれる */
export function explore(
  board: Board,
  start: Pair,
  visit: (pair: Pair, depth: number, first: Direction | undefined) => boolean | void,
): void {
  const seen = new Set<number>([key(board, start)]);
  let frontier: { pair: Pair; first?: Direction }[] = [{ pair: start }];
  for (let depth = 0; frontier.length; depth++) {
    const next: typeof frontier = [];
    for (const node of frontier) {
      if (visit(node.pair, depth, node.first) === true) return;
      for (const dir of DIRECTIONS) {
        const moved = step(board, node.pair, dir);
        const k = key(board, moved);
        if (seen.has(k)) continue;
        seen.add(k);
        next.push({ pair: moved, first: node.first ?? dir });
      }
    }
    frontier = next;
  }
}

/** ゴールまでの最短手数と、最短の 1 手目。たどり着けなければ undefined */
export function solve(
  board: Board,
  start: Pair,
  goals: Pair,
): { moves: number; first?: Direction } | undefined {
  let result: { moves: number; first?: Direction } | undefined;
  explore(board, start, (pair, depth, first) => {
    if (!isSolved(pair, goals)) return false;
    result = { moves: depth, first };
    return true;
  });
  return result;
}

// --- ステージの文字列表現 ---

/** ステージの絵。"#" 壁 / "." 床 / "A" "B" コマ / "a" "b" それぞれのゴール */
export interface ParsedStage {
  board: Board;
  start: Pair;
  goals: Pair;
}

export function parseStage(rows: readonly string[]): ParsedStage {
  const found: Partial<Record<"A" | "B" | "a" | "b", Pos>> = {};
  const walls = rows.map((line, row) =>
    [...line]
      .map((ch, col) => {
        if (ch === "A" || ch === "B" || ch === "a" || ch === "b") {
          if (found[ch]) throw new Error(`stage has two "${ch}"`);
          found[ch] = { row, col };
          return ".";
        }
        if (ch !== "#" && ch !== ".") throw new Error(`unknown cell "${ch}"`);
        return ch;
      })
      .join(""),
  );
  const { A, B, a, b } = found;
  if (!A || !B || !a || !b) throw new Error("stage needs A, B, a and b");
  const width = rows[0]?.length ?? 0;
  if (rows.some((line) => line.length !== width)) throw new Error("stage rows differ in length");
  return { board: { width, height: rows.length, walls }, start: { a: A, b: B }, goals: { a, b } };
}

export function formatStage({ board, start, goals }: ParsedStage): string[] {
  const rows = board.walls.map((line) => [...line]);
  rows[goals.a.row]![goals.a.col] = "a";
  rows[goals.b.row]![goals.b.col] = "b";
  rows[start.a.row]![start.a.col] = "A";
  rows[start.b.row]![start.b.col] = "B";
  return rows.map((r) => r.join(""));
}
