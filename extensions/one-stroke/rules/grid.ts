// extensions/one-stroke/rules/grid.ts
//
// 一筆書きの盤・線の判定・解き方の探索・ステージ生成。ルールセット・ステージ作り・画面が同じ実装を使う。
//
// - 盤は 1 行 1 文字列で "#" が通れないマス、"." が通るマス、"S" がスタート
// - 線はスタートから上下左右のとなりへ進み、通るマスを 1 回ずつ、すべて通ったらクリア
// - マスは index（row * width + col）で表す
import type { IGameRNG } from "@engine/sdk";

export interface Grid {
  width: number;
  height: number;
  /** 1 行 1 文字列。"#" 通れない / "." 通る */
  blocks: string[];
  /** スタートのマス */
  start: number;
}

export const rowOf = (g: Pick<Grid, "width">, cell: number) => Math.floor(cell / g.width);
export const colOf = (g: Pick<Grid, "width">, cell: number) => cell % g.width;

export function isOpen(g: Grid, cell: number): boolean {
  if (!Number.isInteger(cell) || cell < 0 || cell >= g.width * g.height) return false;
  return g.blocks[rowOf(g, cell)]![colOf(g, cell)] !== "#";
}

/** 通るマスの数（= 解いたときの線の長さ） */
export function openCount(g: Grid): number {
  return g.blocks.join("").replace(/#/g, "").length;
}

/** 上下左右のとなりの通るマス */
export function neighbors(g: Grid, cell: number): number[] {
  const r = rowOf(g, cell);
  const c = colOf(g, cell);
  const out: number[] = [];
  if (r > 0) out.push(cell - g.width);
  if (r < g.height - 1) out.push(cell + g.width);
  if (c > 0) out.push(cell - 1);
  if (c < g.width - 1) out.push(cell + 1);
  return out.filter((n) => isOpen(g, n));
}

export const adjacent = (g: Grid, a: number, b: number) => neighbors(g, a).includes(b);

/** スタートから始まり、となりへ進み、同じマスを 2 回通らない線か */
export function isValidPath(g: Grid, path: readonly number[]): boolean {
  if (path[0] !== g.start) return false;
  const seen = new Set<number>();
  for (let i = 0; i < path.length; i++) {
    const cell = path[i]!;
    if (!isOpen(g, cell) || seen.has(cell)) return false;
    if (i > 0 && !adjacent(g, path[i - 1]!, cell)) return false;
    seen.add(cell);
  }
  return true;
}

export const isComplete = (g: Grid, path: readonly number[]) =>
  path.length === openCount(g) && isValidPath(g, path);

// --- 探索 ---

export interface SearchResult {
  /** 見つかった解（線の続きを含む全体）。最初の 1 つ */
  solution?: number[];
  /** 数えた解の数（limit で打ち切る） */
  count: number;
  /** 調べる回数の上限に達した（count・solution は途中まで） */
  exhausted: boolean;
}

/**
 * prefix（スタートから始まる正しい線）の続きで、すべてのマスを通る線を探す。
 * 解を limit 個見つけるか、調べる回数が budget を超えたら打ち切る。
 * 枝刈り: 残りのマスがつながっている・行き止まり（残りのとなりが 1 つ以下）が線の終わり以外に無い
 */
export function search(
  g: Grid,
  prefix: readonly number[],
  { limit = 1, budget = 200_000 } = {},
): SearchResult {
  const total = openCount(g);
  const visited = new Uint8Array(g.width * g.height);
  for (const c of prefix) visited[c] = 1;
  const path = [...prefix];
  let count = 0;
  let nodes = 0;
  let solution: number[] | undefined;
  const nbrs = Array.from({ length: g.width * g.height }, (_, c) =>
    isOpen(g, c) ? neighbors(g, c) : [],
  );
  const freeDegree = (c: number) => nbrs[c]!.filter((n) => !visited[n]).length;

  /** 今の端から、残りのマスがすべてつながっているか */
  const connected = (end: number, remaining: number) => {
    const seen = new Uint8Array(visited.length);
    const stack = [end];
    seen[end] = 1;
    let reached = 0;
    while (stack.length) {
      const c = stack.pop()!;
      for (const n of nbrs[c]!) {
        if (visited[n] || seen[n]) continue;
        seen[n] = 1;
        reached++;
        stack.push(n);
      }
    }
    return reached === remaining;
  };

  const dfs = (): boolean => {
    if (++nodes > budget) return true;
    if (path.length === total) {
      count++;
      solution ??= [...path];
      return count >= limit;
    }
    const end = path[path.length - 1]!;
    const remaining = total - path.length;
    if (!connected(end, remaining)) return false;
    // 行き止まり（自分以外に出口が 1 つ以下）の空きマスは、線の終わりにしかなれない
    let deadEnds = 0;
    for (let c = 0; c < visited.length; c++) {
      if (visited[c] || !nbrs[c]!.length) continue;
      const exits = nbrs[c]!.filter((n) => !visited[n] || n === end).length;
      if (exits <= 1) deadEnds++;
    }
    if (deadEnds > 1) return false;
    // 出口の少ないマスから試す（Warnsdorff）
    const next = nbrs[end]!.filter((n) => !visited[n]).sort(
      (a, b) => freeDegree(a) - freeDegree(b),
    );
    for (const n of next) {
      visited[n] = 1;
      path.push(n);
      const stop = dfs();
      path.pop();
      visited[n] = 0;
      if (stop) return true;
    }
    return false;
  };

  if (isValidPath(g, prefix)) dfs();
  return { solution, count, exhausted: nodes > budget };
}

/**
 * 手ごわさの目安: 先を読まずにランダムな向きへ進み、行き止まったら戻る探し方で、解が見つかるまでに
 * 調べたマスの数（runs 回の平均。budget で打ち切る）。わなが多いステージほど大きい
 */
export function trapScore(g: Grid, rng: IGameRNG, runs = 5, budget = 50_000): number {
  const total = openCount(g);
  const nbrs = Array.from({ length: g.width * g.height }, (_, c) =>
    isOpen(g, c) ? neighbors(g, c) : [],
  );
  let sum = 0;
  for (let run = 0; run < runs; run++) {
    const visited = new Uint8Array(g.width * g.height);
    visited[g.start] = 1;
    let nodes = 0;
    const dfs = (end: number, length: number): boolean => {
      if (++nodes > budget) return true;
      if (length === total) return true;
      const next = nbrs[end]!.filter((n) => !visited[n]);
      for (let i = next.length - 1; i > 0; i--) {
        const j = rng.nextInt(0, i);
        [next[i], next[j]] = [next[j]!, next[i]!];
      }
      for (const n of next) {
        visited[n] = 1;
        if (dfs(n, length + 1)) return true;
        visited[n] = 0;
      }
      return false;
    };
    dfs(g.start, 1);
    sum += Math.min(nodes, budget);
  }
  return sum / runs;
}

// --- 生成 ---

export interface GridSpec {
  width: number;
  height: number;
  /** 通れないマスの割合（目安。2 マスずつ置くので少しずれる） */
  blockRatio: number;
}

/** 何もない盤を端から端へ蛇行する線 */
function serpentine(width: number, height: number): number[] {
  const path: number[] = [];
  for (let r = 0; r < height; r++) {
    for (let i = 0; i < width; i++) path.push(r * width + (r % 2 === 0 ? i : width - 1 - i));
  }
  return path;
}

/**
 * 何もない盤のすべてのマスを通る線を、ランダムに曲げる（backbite: 線の端を、となりの線の途中に
 * つなぎ替え、余った側を裏返す。何回くり返しても全部のマスを 1 回ずつ通る線のまま）
 */
function randomFullPath(width: number, height: number, rng: IGameRNG): number[] {
  const full: Grid = {
    width,
    height,
    blocks: Array.from({ length: height }, () => ".".repeat(width)),
    start: 0,
  };
  let path = serpentine(width, height);
  const moves = width * height * 30;
  for (let m = 0; m < moves; m++) {
    if (rng.nextFloat() < 0.5) path.reverse();
    const end = path[path.length - 1]!;
    const prev = path[path.length - 2];
    const options = neighbors(full, end).filter((n) => n !== prev);
    if (!options.length) continue;
    const at = path.indexOf(options[rng.nextInt(0, options.length - 1)]!);
    path = [...path.slice(0, at + 1), ...path.slice(at + 1).reverse()];
  }
  return path;
}

/**
 * 1 回の試行: 何もない盤のすべてのマスを通るランダムな線を作り、線が「a → b → c → d で a と d が
 * となり」と寄り道しているところの b・c を通れないマスにする（a から d へ近道しても線はつながる）。
 * これを盤のあちこちでくり返し、通れないマスを散らす。残った線が解。
 * 1 行・1 列まるごと通れなくなったら（盤が小さくなっただけなので）undefined
 */
export function tryGenerate(
  spec: GridSpec,
  rng: IGameRNG,
): { grid: Grid; solution: number[] } | undefined {
  const { width, height } = spec;
  const size = width * height;
  let path = randomFullPath(width, height, rng);
  const target = Math.round(size * spec.blockRatio);
  const isNeighbor = (a: number, b: number) =>
    (Math.abs(a - b) === 1 && Math.floor(a / width) === Math.floor(b / width)) ||
    Math.abs(a - b) === width;
  const removed = new Set<number>();
  // 通れないマスが固まらないよう、すでに通れないマスのとなりの寄り道は使わない
  const touchesRemoved = (c: number) =>
    [c - width, c + width, c % width > 0 ? c - 1 : -1, c % width < width - 1 ? c + 1 : -1].some(
      (n) => removed.has(n),
    );
  for (let tries = 0; size - path.length < target && tries < size * 6; tries++) {
    const k = rng.nextInt(0, path.length - 4);
    const [b, c] = [path[k + 1]!, path[k + 2]!];
    if (!isNeighbor(path[k]!, path[k + 3]!) || touchesRemoved(b) || touchesRemoved(c)) continue;
    removed.add(b).add(c);
    path = [...path.slice(0, k + 1), ...path.slice(k + 3)];
  }
  const kept = new Set(path);
  const blocks = Array.from({ length: height }, (_, r) =>
    Array.from({ length: width }, (_, c) => (kept.has(r * width + c) ? "." : "#")).join(""),
  );
  const fullRow = blocks.some((line) => !line.includes("."));
  const fullCol = Array.from({ length: width }, (_, c) => c).some((c) =>
    blocks.every((line) => line[c] === "#"),
  );
  if (fullRow || fullCol) return undefined;
  // スタートは線のどちらの端でもよい
  if (rng.nextFloat() < 0.5) path.reverse();
  return { grid: { width, height, blocks, start: path[0]! }, solution: path };
}

/** 条件に合うステージを作る（作れるまで試す。何もしなければ必ず作れるので、最後は通れないマスを減らす） */
export function generateGrid(spec: GridSpec, rng: IGameRNG): { grid: Grid; solution: number[] } {
  for (let relax = 0; ; relax++) {
    const blockRatio = relax < 20 ? spec.blockRatio : 0;
    const made = tryGenerate({ ...spec, blockRatio }, rng);
    if (made) return made;
  }
}

// --- 文字列表現 ---

const STEP: Record<string, [number, number]> = { U: [-1, 0], D: [1, 0], L: [0, -1], R: [0, 1] };

/** 線を "RRDL…"（上下左右の頭文字）にする */
export function movesOf(g: Grid, path: readonly number[]): string {
  let out = "";
  for (let i = 1; i < path.length; i++) {
    const d = path[i]! - path[i - 1]!;
    out += d === 1 ? "R" : d === -1 ? "L" : d === g.width ? "D" : "U";
  }
  return out;
}

/** "RRDL…" をスタートからの線にする */
export function pathOf(g: Grid, moves: string): number[] {
  const path = [g.start];
  for (const m of moves) {
    const [dr, dc] = STEP[m] ?? [0, 0];
    const last = path[path.length - 1]!;
    path.push((rowOf(g, last) + dr) * g.width + colOf(g, last) + dc);
  }
  return path;
}

/** "#" 通れない / "." 通る / "S" スタート */
export function parseGrid(rows: readonly string[]): Grid {
  const width = rows[0]?.length ?? 0;
  let start = -1;
  const blocks = rows.map((line, r) => {
    if (line.length !== width) throw new Error(`row ${r} has length ${line.length}, not ${width}`);
    return [...line]
      .map((ch, c) => {
        if (ch === "S") {
          if (start >= 0) throw new Error("two starts");
          start = r * width + c;
          return ".";
        }
        if (ch !== "#" && ch !== ".") throw new Error(`unknown cell "${ch}"`);
        return ch;
      })
      .join("");
  });
  if (start < 0) throw new Error("no start");
  return { width, height: rows.length, blocks, start };
}

export function formatGrid(g: Grid): string[] {
  return g.blocks.map((line, r) =>
    [...line].map((ch, c) => (r * g.width + c === g.start ? "S" : ch)).join(""),
  );
}
