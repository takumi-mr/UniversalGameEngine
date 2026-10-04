// extensions/nonogram/rules/NonogramRuleset.ts
//
// ノノグラム（お絵かきパズル）のルール。行・列の数字（ヒント）どおりにマスを塗ると絵が出てくる 1 人用パズル。
// ルールは問題集（NonogramCatalog）を受け取って動くだけで、難易度や問題の中身は puzzles/ にある。
//
// 流れ: 部屋に入ったら問題を選ぶ（SELECT_PUZZLE）→ マスを塗る・印を付ける（MARK）→ 全部の行と列が
// ヒントどおりになったら解けた（solved）。解けた後も同じ部屋で次の問題を選べる（部屋は終わらない）。
// 正解の判定はヒントとの照合で、正解の絵は状態に入れない（答えが 1 つの問題だけを出すので同じこと）。
import { z } from "zod";
import {
  requireRng,
  type BaseGameAction,
  type BaseGameState,
  type GameResult,
  type GameRuleset,
  type IGameRNG,
} from "@engine/sdk";
import {
  CROSSED,
  EMPTY,
  FILLED,
  cluesOf,
  emptyGrid,
  isSolved,
  type CellMark,
} from "@engine/ext-nonogram/rules/clues";
import {
  RANDOM_PREFIX,
  randomPuzzleId,
  type NonogramCatalog,
} from "@engine/ext-nonogram/rules/catalog";
import { generateRandomPicture } from "@engine/ext-nonogram/rules/generator";

/** 盤の一辺の上限（スキーマの範囲） */
export const MAX_SIZE = 25;

/** 遊んでいる問題（ヒントだけ。正解の絵は持たない） */
export interface NonogramPuzzle {
  /** 用意した問題の id、またはおまかせ問題の `random:<難易度>` */
  id: string;
  tier: string;
  width: number;
  height: number;
  rowClues: number[][];
  colClues: number[][];
}

export interface NonogramState extends BaseGameState {
  /** まだ選んでいなければ null */
  puzzle: NonogramPuzzle | null;
  /** 1 行 1 文字列。"#" 塗る / "x" 印 / "." 何もしていない（clues.ts） */
  grid: string[];
  solved: boolean;
  /** この問題で MARK した回数 */
  moves: number;
  /** この部屋で解いた、用意した問題の id（解いた順） */
  cleared: string[];
}

export type MarkKind = "fill" | "cross" | "clear";

export interface CellRef {
  row: number;
  col: number;
}

export type NonogramAction =
  | (BaseGameAction & { type: "SELECT_PUZZLE"; puzzleId: string })
  /** 1 回のなぞり（ドラッグ）でまとめて同じ印にする */
  | (BaseGameAction & { type: "MARK"; cells: CellRef[]; mark: MarkKind })
  /** 今の問題を最初からやり直す */
  | (BaseGameAction & { type: "RESET" });

export interface NonogramOptions {
  /** 最初から遊ぶ問題（ヘルプの図解など。省略すると部屋に入ってから選ぶ） */
  puzzleId?: string;
}

const MARK_CHAR: Record<MarkKind, CellMark> = { fill: FILLED, cross: CROSSED, clear: EMPTY };

const cellSchema = z.object({
  row: z
    .number()
    .int()
    .min(0)
    .max(MAX_SIZE - 1),
  col: z
    .number()
    .int()
    .min(0)
    .max(MAX_SIZE - 1),
});

export const NonogramActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SELECT_PUZZLE"), puzzleId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal("MARK"),
    cells: z.array(cellSchema).min(1).max(MAX_SIZE),
    mark: z.enum(["fill", "cross", "clear"]),
  }),
  z.object({ type: z.literal("RESET") }),
]);

const inBoard = (puzzle: NonogramPuzzle, { row, col }: CellRef) =>
  row >= 0 && row < puzzle.height && col >= 0 && col < puzzle.width;

/** 盤面の (row, col) を ch に置き換えた盤面 */
function withCells(grid: readonly string[], cells: readonly CellRef[], ch: CellMark): string[] {
  const rows = grid.map((row) => [...row]);
  for (const { row, col } of cells) rows[row]![col] = ch;
  return rows.map((row) => row.join(""));
}

/** 問題集を受け取ってノノグラムのルールを作る */
export function createNonogramRuleset(
  catalog: NonogramCatalog,
): GameRuleset<NonogramState, NonogramAction, NonogramOptions> {
  const pictures = new Map(catalog.puzzles.map((p) => [p.id, p]));
  const tiers = new Map(catalog.tiers.map((t) => [t.id, t]));

  /** id から問題を作る。おまかせ問題は rng で絵を作る。知らない id なら undefined */
  function loadPuzzle(puzzleId: string, rng: IGameRNG | undefined): NonogramPuzzle | undefined {
    if (puzzleId.startsWith(RANDOM_PREFIX)) {
      const tier = tiers.get(puzzleId.slice(RANDOM_PREFIX.length));
      if (!tier) return undefined;
      const picture = generateRandomPicture(tier, requireRng(rng, "Nonogram"));
      return { id: puzzleId, tier: tier.id, ...cluesOf(picture) };
    }
    const def = pictures.get(puzzleId);
    return def && { id: def.id, tier: def.tier, ...cluesOf(def.picture) };
  }

  const isKnownPuzzle = (puzzleId: string) =>
    puzzleId.startsWith(RANDOM_PREFIX)
      ? tiers.has(puzzleId.slice(RANDOM_PREFIX.length))
      : pictures.has(puzzleId);

  /** 問題を盤に載せた状態 */
  function start(state: NonogramState, puzzle: NonogramPuzzle): NonogramState {
    return {
      ...state,
      puzzle,
      grid: emptyGrid(puzzle.width, puzzle.height),
      solved: false,
      moves: 0,
    };
  }

  /** MARK で実際に変わるマスがあるか */
  const changesSomething = (state: NonogramState, cells: readonly CellRef[], mark: MarkKind) =>
    cells.some(({ row, col }) => state.grid[row]?.[col] !== MARK_CHAR[mark]);

  function isValidAction(state: NonogramState, action: NonogramAction): boolean {
    if (state.status !== "PLAYING") return false;
    switch (action.type) {
      case "SELECT_PUZZLE":
        return isKnownPuzzle(action.puzzleId);
      case "MARK": {
        const { puzzle } = state;
        if (!puzzle || state.solved) return false;
        if (!action.cells.every((cell) => inBoard(puzzle, cell))) return false;
        return changesSomething(state, action.cells, action.mark);
      }
      case "RESET":
        return !!state.puzzle && !state.solved && state.grid.some((row) => /[^.]/.test(row));
      default:
        return false;
    }
  }

  return {
    getInitialState(options, rng) {
      const base: NonogramState = {
        status: "WAITING",
        players: { "1": null },
        activePlayers: [],
        puzzle: null,
        grid: [],
        solved: false,
        moves: 0,
        cleared: [],
      };
      const puzzle = options?.puzzleId ? loadPuzzle(options.puzzleId, rng) : undefined;
      return puzzle ? start(base, puzzle) : base;
    },

    actionSchema: NonogramActionSchema,

    isValidAction,

    explainInvalidAction(state, action) {
      if (state.status !== "PLAYING") return undefined;
      if (action.type === "SELECT_PUZZLE") {
        return isKnownPuzzle(action.puzzleId) ? undefined : { code: "UNKNOWN_PUZZLE" };
      }
      if (!state.puzzle) return { code: "NO_PUZZLE" };
      if (state.solved) return { code: "ALREADY_SOLVED" };
      if (action.type === "MARK" && !action.cells.every((c) => inBoard(state.puzzle!, c))) {
        return { code: "OUT_OF_BOARD" };
      }
      return undefined;
    },

    reduce(state, action, rng) {
      switch (action.type) {
        case "SELECT_PUZZLE": {
          const puzzle = loadPuzzle(action.puzzleId, rng);
          return puzzle ? start(state, puzzle) : state;
        }
        case "MARK": {
          const grid = withCells(state.grid, action.cells, MARK_CHAR[action.mark]);
          const solved = !!state.puzzle && isSolved(grid, state.puzzle);
          const id = state.puzzle?.id ?? "";
          const firstClear = solved && pictures.has(id) && !state.cleared.includes(id);
          return {
            ...state,
            grid,
            solved,
            moves: state.moves + 1,
            cleared: firstClear ? [...state.cleared, id] : state.cleared,
          };
        }
        case "RESET":
          return state.puzzle ? start(state, state.puzzle) : state;
        default:
          return state;
      }
    },

    // 1 人で次々に問題を解く部屋なので、解いても部屋は終わらない
    checkWinCondition(): GameResult {
      return { isFinished: false };
    },

    getLegalActions(state, playerId) {
      if (state.status !== "PLAYING") return [];
      const actions: NonogramAction[] = [
        ...catalog.puzzles.map((p) => ({
          type: "SELECT_PUZZLE" as const,
          puzzleId: p.id,
          playerId,
        })),
        ...catalog.tiers.map((t) => ({
          type: "SELECT_PUZZLE" as const,
          puzzleId: randomPuzzleId(t.id),
          playerId,
        })),
      ];
      const { puzzle } = state;
      if (!puzzle || state.solved) return actions;
      for (let row = 0; row < puzzle.height; row++) {
        for (let col = 0; col < puzzle.width; col++) {
          for (const mark of ["fill", "cross", "clear"] as const) {
            if (state.grid[row]![col] !== MARK_CHAR[mark]) {
              actions.push({ type: "MARK", cells: [{ row, col }], mark, playerId });
            }
          }
        }
      }
      const reset: NonogramAction = { type: "RESET", playerId };
      if (isValidAction(state, reset)) actions.push(reset);
      return actions;
    },
  };
}
