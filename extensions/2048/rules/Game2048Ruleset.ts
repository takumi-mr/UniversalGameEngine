// 2048（スライドパズル）のルール。
//
// - N×N の盤面で、上下左右のどれかに全タイルを寄せる。同じ数字がぶつかると 1 枚に合体して倍になり、その数だけ得点
//   （1 回の移動で合体するのは 1 枚につき 1 回まで）
// - 盤面が変わる移動のあと、空きマスのどこかに 2（90%）か 4（10%）が出る（乱数は IGameRNG）
// - 目標の数字（既定 2048）を作ったらクリア。そのまま続けてもよく、「終える」でいつでも終局できる
// - どの方向にも動かせなくなったら終局。目標に届いていればクリア（勝ち）、届いていなければ負け
// - タイルは id を持ち、画面はそれでスライド・合体のアニメーションを描く（id は既存の最大 + 1 で決定論的に採番）
import { z } from "zod";
import {
  requireRng,
  type BaseGameState,
  type GameResult,
  type GameRuleset,
  type IGameRNG,
  createWeightedTable,
  pickOne,
} from "@engine/sdk";

export type Direction = "UP" | "DOWN" | "LEFT" | "RIGHT";
export const DIRECTIONS: readonly Direction[] = ["UP", "DOWN", "LEFT", "RIGHT"];

export interface Tile {
  id: number;
  value: number;
}

export interface Game2048State extends BaseGameState {
  size: number;
  /** 行優先（index = row * size + col）。空きマスは null */
  cells: (Tile | null)[];
  score: number;
  moves: number;
  /** クリアに必要な数字 */
  target: number;
  /** 目標の数字を作った */
  reached: boolean;
  /** プレイヤーが自分で終えた */
  ended: boolean;
  nextTileId: number;
  /** 直前の移動で合体してできたタイル・新しく出たタイル（画面の演出用） */
  lastMerged: number[];
  lastSpawned: number | null;
}

export type Game2048Action =
  | { type: "MOVE"; playerId?: string; direction: Direction }
  | { type: "END"; playerId?: string };

export interface Game2048Options {
  // エンジンのシード（serverSeed / clientSeed）などもこのオブジェクトで渡される
  [key: string]: unknown;
  size?: number;
  target?: number;
}

export const MIN_SIZE = 3;
export const MAX_SIZE = 8;
export const DEFAULT_SIZE = 4;
export const TARGETS = [256, 512, 1024, 2048, 4096, 8192] as const;
export const DEFAULT_TARGET = 2048;

// --- 盤面の操作 ---

/** 方向ごとに「寄せる向きに並べた各列（行）の index 列」を返す。先頭が寄せる側の端 */
function lines(size: number, direction: Direction): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < size; i++) {
    const line: number[] = [];
    for (let j = 0; j < size; j++) {
      switch (direction) {
        case "LEFT":
          line.push(i * size + j);
          break;
        case "RIGHT":
          line.push(i * size + (size - 1 - j));
          break;
        case "UP":
          line.push(j * size + i);
          break;
        case "DOWN":
          line.push((size - 1 - j) * size + i);
          break;
      }
    }
    out.push(line);
  }
  return out;
}

interface SlideResult {
  cells: (Tile | null)[];
  gained: number;
  merged: number[];
  changed: boolean;
}

/** 盤面を direction に寄せる（新しいタイルは出さない）。純粋関数 */
export function slide(cells: (Tile | null)[], size: number, direction: Direction): SlideResult {
  const next: (Tile | null)[] = Array<Tile | null>(cells.length).fill(null);
  let gained = 0;
  const merged: number[] = [];
  let changed = false;

  for (const line of lines(size, direction)) {
    const tiles = line.map((i) => cells[i]).filter((t): t is Tile => t !== null);
    const packed: Tile[] = [];
    for (let k = 0; k < tiles.length; k++) {
      const tile = tiles[k];
      const following = tiles[k + 1];
      if (following && following.value === tile.value) {
        // 寄せる側のタイルの id を残す（画面では手前のタイルに吸い込まれて見える）
        const value = tile.value * 2;
        packed.push({ id: tile.id, value });
        merged.push(tile.id);
        gained += value;
        k++;
      } else {
        packed.push({ ...tile });
      }
    }
    line.forEach((cellIndex, j) => {
      const tile = packed[j] ?? null;
      next[cellIndex] = tile;
      const before = cells[cellIndex];
      if ((before?.id ?? null) !== (tile?.id ?? null) || before?.value !== tile?.value) {
        changed = true;
      }
    });
  }
  return { cells: next, gained, merged, changed };
}

export function canMove(cells: (Tile | null)[], size: number, direction: Direction): boolean {
  return slide(cells, size, direction).changed;
}

/** 新しいタイルの値: 2（90%）か 4（10%） */
const SPAWN_VALUES = createWeightedTable([4, 2], [1, 9]);

/** 空きマスのどこかに 2（90%）か 4（10%）を置く。置いたタイルの id を返す */
function spawn(state: Game2048State, rng: IGameRNG): number | null {
  const empty = state.cells.flatMap((t, i) => (t === null ? [i] : []));
  if (empty.length === 0) return null;
  const at = pickOne(rng, empty);
  const value = SPAWN_VALUES.pick(rng);
  const id = state.nextTileId++;
  state.cells[at] = { id, value };
  return id;
}

const maxTile = (state: Game2048State): number =>
  state.cells.reduce((m, t) => Math.max(m, t?.value ?? 0), 0);

const isStuck = (state: Game2048State): boolean =>
  DIRECTIONS.every((d) => !canMove(state.cells, state.size, d));

const clampInt = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : fallback;

// --- ルールセット ---

export const Game2048Ruleset: GameRuleset<Game2048State, Game2048Action, Game2048Options> = {
  getInitialState: (options, rngArg) => {
    const rng = requireRng(rngArg, "Game2048");
    const size = clampInt(options?.size, MIN_SIZE, MAX_SIZE, DEFAULT_SIZE);
    const target = (TARGETS as readonly number[]).includes(options?.target as number)
      ? (options?.target as number)
      : DEFAULT_TARGET;
    const state: Game2048State = {
      status: "WAITING",
      players: { 1: null },
      activePlayers: [],
      size,
      cells: Array<Tile | null>(size * size).fill(null),
      score: 0,
      moves: 0,
      target,
      reached: false,
      ended: false,
      nextTileId: 1,
      lastMerged: [],
      lastSpawned: null,
    };
    spawn(state, rng);
    state.lastSpawned = spawn(state, rng);
    return state;
  },

  actionSchema: z.discriminatedUnion("type", [
    z.object({ type: z.literal("MOVE"), direction: z.enum(DIRECTIONS) }),
    z.object({ type: z.literal("END") }),
  ]),

  isValidAction: (state, action) => {
    if (state.status !== "PLAYING" || state.ended) return false;
    if (action.type === "END") return state.reached;
    return canMove(state.cells, state.size, action.direction);
  },

  reduce: (prev, action, rngArg) => {
    const rng = requireRng(rngArg, "Game2048");
    const state = structuredClone(prev) as Game2048State;

    if (action.type === "END") {
      state.ended = true;
      state.lastMerged = [];
      state.lastSpawned = null;
      return state;
    }

    const result = slide(state.cells, state.size, action.direction);
    if (!result.changed) return state;
    state.cells = result.cells;
    state.score += result.gained;
    state.moves += 1;
    state.lastMerged = result.merged;
    state.lastSpawned = spawn(state, rng);
    if (maxTile(state) >= state.target) state.reached = true;
    return state;
  },

  checkWinCondition: (state): GameResult => {
    // 開始前だけは決着なし。終局した状態でも（勝者の記録・レーティングのために）評価し直されるので、
    // status が FINISHED でも中身で判定する
    if (state.status === "WAITING") return { isFinished: false };
    if (!state.ended && !isStuck(state)) return { isFinished: false };
    const player = Object.values(state.players ?? {}).find((p): p is string => !!p);
    return {
      isFinished: true,
      winnerIds: state.reached && player ? [player] : [],
      message: `${state.reached ? "Clear!" : "Game over"} Score: ${state.score} (max tile ${maxTile(state)})`,
    };
  },

  // 拒否の理由: 動かない方向・まだ終えられないとき
  explainInvalidAction: (state, action) => {
    if (state.status !== "PLAYING" || state.ended) return undefined;
    if (action.type === "END") return state.reached ? undefined : { code: "NOT_REACHED" };
    return canMove(state.cells, state.size, action.direction) ? undefined : { code: "CANNOT_MOVE" };
  },

  getLegalActions: (state, playerId) => {
    if (state.status !== "PLAYING" || state.ended) return [];
    const moves: Game2048Action[] = DIRECTIONS.filter((d) =>
      canMove(state.cells, state.size, d),
    ).map((direction) => ({ type: "MOVE", playerId, direction }));
    // 目標に届いたら、続けずに終えることもできる
    return state.reached ? [...moves, { type: "END", playerId }] : moves;
  },
};
