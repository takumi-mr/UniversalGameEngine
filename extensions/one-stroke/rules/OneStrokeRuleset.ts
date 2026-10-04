// extensions/one-stroke/rules/OneStrokeRuleset.ts
//
// 一筆書きのルール。スタートから上下左右のとなりへ線を引き、通れるマスをすべて 1 回ずつ通ったらクリア。
// 盤と判定は grid.ts。ルールはステージ集（OneStrokeCatalog）を受け取って動くだけで、
// 難易度やステージの中身は puzzles/ にある。
//
// 流れ: 部屋に入ったらステージを選ぶ（SELECT_STAGE）→ 線を引く・戻す（DRAW。1 回のなぞりで 1 手）・
// やり直す（RESET）・ヒント（HINT）→ クリア。ヒントを使わずに解くと ★3。部屋は終わらず、続けて次を選べる。
// 解の 1 つ（ヒントの手がかり）は Secret にして、誰にも配らない。
import { z } from "zod";
import {
  createSecret,
  requireRng,
  type BaseGameAction,
  type BaseGameState,
  type GameResult,
  type GameRuleset,
  type IGameRNG,
  type Secret,
} from "@engine/sdk";
import {
  generateGrid,
  isComplete,
  isValidPath,
  neighbors,
  openCount,
  parseGrid,
  pathOf,
  search,
  type Grid,
} from "@engine/ext-one-stroke/rules/grid";
import {
  RANDOM_PREFIX,
  randomStageId,
  type OneStrokeCatalog,
} from "@engine/ext-one-stroke/rules/catalog";

/** 盤のマスの数の上限（スキーマの範囲） */
export const MAX_CELLS = 400;

/** ヒントで先を探すときの上限（調べる局面の数） */
const HINT_BUDGET = 100_000;

/** 遊んでいるステージ */
export interface OneStrokeStage extends Grid {
  /** 用意したステージの id、またはおまかせの `random:<難易度>` */
  id: string;
  tier: string;
  /** 通るマスの数（解いたときの線の長さ） */
  cells: number;
}

/** ヒント: 次に進むマス、または「ここまで戻ろう」（線の先頭から残すマスの数） */
export type OneStrokeHint = { next: number } | { back: number };

export interface OneStrokeState extends BaseGameState {
  /** まだ選んでいなければ null */
  stage: OneStrokeStage | null;
  /** スタートから引いた線（マスの index） */
  path: number[];
  solved: boolean;
  /** 解いたときの星（1〜3） */
  stars: number;
  /** このステージで使ったヒントの回数 */
  hintsUsed: number;
  /** 直前に頼んだヒント（線を引いたら消える） */
  hint: OneStrokeHint | null;
  /** 解の 1 つ。ヒントの手がかりで、誰にも見せない */
  solution: Secret<number[]> | null;
  /** この部屋で解いた、用意したステージ → いちばん良い星 */
  cleared: Record<string, number>;
}

export type OneStrokeAction =
  | (BaseGameAction & { type: "SELECT_STAGE"; stageId: string })
  /** 線の先頭から keep マスを残し、cells を続けて引く（戻すだけなら cells は空） */
  | (BaseGameAction & { type: "DRAW"; keep: number; cells: number[] })
  | (BaseGameAction & { type: "RESET" })
  | (BaseGameAction & { type: "HINT" });

export interface OneStrokeOptions {
  /** 最初から遊ぶステージ（ヘルプの図解など。省略すると部屋に入ってから選ぶ） */
  stageId?: string;
}

const cellIndex = z
  .number()
  .int()
  .min(0)
  .max(MAX_CELLS - 1);

export const OneStrokeActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SELECT_STAGE"), stageId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal("DRAW"),
    keep: z.number().int().min(1).max(MAX_CELLS),
    cells: z.array(cellIndex).max(MAX_CELLS),
  }),
  z.object({ type: z.literal("RESET") }),
  z.object({ type: z.literal("HINT") }),
]);

/** 星: ヒントなしで 3、1 回で 2、それより多いと 1 */
export const starsFor = (hintsUsed: number) => (hintsUsed === 0 ? 3 : hintsUsed === 1 ? 2 : 1);

/** DRAW を当てた後の線 */
export const drawnPath = (path: readonly number[], keep: number, cells: readonly number[]) => [
  ...path.slice(0, keep),
  ...cells,
];

/** ステージ集を受け取って一筆書きのルールを作る */
export function createOneStrokeRuleset(
  catalog: OneStrokeCatalog,
): GameRuleset<OneStrokeState, OneStrokeAction, OneStrokeOptions> {
  const defs = new Map(catalog.stages.map((s) => [s.id, s]));
  const tiers = new Map(catalog.tiers.map((t) => [t.id, t]));

  const isKnownStage = (id: string) =>
    id.startsWith(RANDOM_PREFIX) ? tiers.has(id.slice(RANDOM_PREFIX.length)) : defs.has(id);

  /** id からステージと解を作る。おまかせは rng で作る。知らない id なら undefined */
  function loadStage(
    id: string,
    rng: IGameRNG | undefined,
  ): { stage: OneStrokeStage; solution: number[] } | undefined {
    let tierId: string;
    let made: { grid: Grid; solution: number[] };
    if (id.startsWith(RANDOM_PREFIX)) {
      const tier = tiers.get(id.slice(RANDOM_PREFIX.length));
      if (!tier) return undefined;
      tierId = tier.id;
      made = generateGrid(tier, requireRng(rng, "OneStroke"));
    } else {
      const def = defs.get(id);
      if (!def) return undefined;
      tierId = def.tier;
      const grid = parseGrid(def.rows);
      made = { grid, solution: pathOf(grid, def.solution) };
    }
    return {
      stage: { ...made.grid, id, tier: tierId, cells: openCount(made.grid) },
      solution: made.solution,
    };
  }

  function begin(state: OneStrokeState, stage: OneStrokeStage, solution: number[]): OneStrokeState {
    return {
      ...state,
      stage,
      path: [stage.start],
      solved: false,
      stars: 0,
      hintsUsed: 0,
      hint: null,
      solution: createSecret(solution, [], null),
    };
  }

  const playable = (state: OneStrokeState) => !!state.stage && !state.solved;

  function isValidAction(state: OneStrokeState, action: OneStrokeAction): boolean {
    if (state.status !== "PLAYING") return false;
    switch (action.type) {
      case "SELECT_STAGE":
        return isKnownStage(action.stageId);
      case "DRAW": {
        const { stage, path } = state;
        if (!stage || state.solved || action.keep > path.length) return false;
        if (action.keep === path.length && action.cells.length === 0) return false;
        return isValidPath(stage, drawnPath(path, action.keep, action.cells));
      }
      case "RESET":
        return playable(state) && state.path.length > 1;
      case "HINT":
        return playable(state);
      default:
        return false;
    }
  }

  return {
    getInitialState(options, rng) {
      const base: OneStrokeState = {
        status: "WAITING",
        players: { "1": null },
        activePlayers: [],
        stage: null,
        path: [],
        solved: false,
        stars: 0,
        hintsUsed: 0,
        hint: null,
        solution: null,
        cleared: {},
      };
      const loaded = options?.stageId ? loadStage(options.stageId, rng) : undefined;
      return loaded ? begin(base, loaded.stage, loaded.solution) : base;
    },

    actionSchema: OneStrokeActionSchema,

    isValidAction,

    explainInvalidAction(state, action) {
      if (state.status !== "PLAYING") return undefined;
      if (action.type === "SELECT_STAGE") {
        return isKnownStage(action.stageId) ? undefined : { code: "UNKNOWN_STAGE" };
      }
      if (!state.stage) return { code: "NO_STAGE" };
      if (state.solved) return { code: "ALREADY_SOLVED" };
      if (action.type === "DRAW") {
        const next = drawnPath(state.path, action.keep, action.cells);
        const seen = new Set<number>();
        for (let i = 0; i < next.length; i++) {
          const cell = next[i]!;
          if (seen.has(cell)) return { code: "VISITED" };
          seen.add(cell);
          if (i > 0 && !neighbors(state.stage, next[i - 1]!).includes(cell)) {
            return { code: "NOT_ADJACENT" };
          }
        }
      }
      return undefined;
    },

    reduce(state, action, rng) {
      switch (action.type) {
        case "SELECT_STAGE": {
          const loaded = loadStage(action.stageId, rng);
          return loaded ? begin(state, loaded.stage, loaded.solution) : state;
        }
        case "DRAW": {
          const { stage } = state;
          if (!stage) return state;
          const path = drawnPath(state.path, action.keep, action.cells);
          const solved = isComplete(stage, path);
          const stars = solved ? starsFor(state.hintsUsed) : 0;
          const best = Math.max(stars, state.cleared[stage.id] ?? 0);
          return {
            ...state,
            path,
            solved,
            stars,
            hint: null,
            cleared:
              solved && defs.has(stage.id) ? { ...state.cleared, [stage.id]: best } : state.cleared,
          };
        }
        case "RESET":
          return state.stage ? { ...state, path: [state.stage.start], hint: null } : state;
        case "HINT": {
          const { stage, path } = state;
          if (!stage) return state;
          return {
            ...state,
            hintsUsed: state.hintsUsed + 1,
            hint: hintFor(stage, path, state.solution?.value),
          };
        }
        default:
          return state;
      }
    },

    // 1 人で次々にステージを解く部屋なので、解いても部屋は終わらない
    checkWinCondition(): GameResult {
      return { isFinished: false };
    },

    getLegalActions(state, playerId) {
      if (state.status !== "PLAYING") return [];
      const actions: OneStrokeAction[] = [
        ...catalog.stages.map((s) => ({ type: "SELECT_STAGE" as const, stageId: s.id, playerId })),
        ...catalog.tiers.map((t) => ({
          type: "SELECT_STAGE" as const,
          stageId: randomStageId(t.id),
          playerId,
        })),
      ];
      const { stage, path } = state;
      if (!stage || state.solved) return actions;
      // 1 マス進む・1 マス戻す
      const visited = new Set(path);
      for (const n of neighbors(stage, path[path.length - 1]!)) {
        if (!visited.has(n))
          actions.push({ type: "DRAW", keep: path.length, cells: [n], playerId });
      }
      if (path.length > 1) {
        actions.push({ type: "DRAW", keep: path.length - 1, cells: [], playerId });
        actions.push({ type: "RESET", playerId });
      }
      actions.push({ type: "HINT", playerId });
      return actions;
    },
  };
}

/**
 * ヒント: 今の線の続きで解けるなら次のマス。解けない（または探しきれない）なら、
 * 用意した解と同じところまで戻るように言う（今の線が用意した解の途中なら、その次のマス）
 */
export function hintFor(
  stage: OneStrokeStage,
  path: readonly number[],
  solution: readonly number[] | undefined,
): OneStrokeHint {
  const found = search(stage, path, { budget: HINT_BUDGET });
  if (found.solution) return { next: found.solution[path.length]! };
  let common = 0;
  while (common < path.length && solution && path[common] === solution[common]) common++;
  if (solution && common === path.length && common < solution.length) {
    return { next: solution[common]! };
  }
  return { back: Math.max(1, common) };
}
