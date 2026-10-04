// extensions/twin-mirror/rules/TwinMirrorRuleset.ts
//
// ふたご鏡のルール。上下左右を 1 つ選ぶと、コマ A はその向きへ、コマ B は左右を入れ替えた向きへ
// 同時に 1 マス進む（動きは board.ts）。2 つのコマを同時にそれぞれのゴールへ乗せたらクリア。
// 最短手数（par）で解くと ★3。ルールはステージ集（TwinMirrorCatalog）を受け取って動くだけで、
// 難易度やステージの中身は puzzles/ にある。
//
// 流れ: 部屋に入ったらステージを選ぶ（SELECT_STAGE）→ 動かす（MOVE）・1 手戻す（UNDO）・やり直す（RESET）・
// ヒント（HINT。使うと ★1）→ クリア。部屋は終わらず、続けて次のステージを選べる。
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
  DIRECTIONS,
  isSolved,
  parseStage,
  samePos,
  solve,
  step,
  type Board,
  type Direction,
  type Pair,
} from "@engine/ext-twin-mirror/rules/board";
import {
  RANDOM_PREFIX,
  randomStageId,
  type TwinMirrorCatalog,
} from "@engine/ext-twin-mirror/rules/catalog";
import { generateStage } from "@engine/ext-twin-mirror/rules/generator";

/** 1 手戻すために覚えておく手数の上限 */
export const MAX_HISTORY = 300;

/** 遊んでいるステージ */
export interface TwinMirrorStage {
  /** 用意したステージの id、またはおまかせの `random:<難易度>` */
  id: string;
  tier: string;
  board: Board;
  start: Pair;
  goals: Pair;
  /** 最短手数 */
  par: number;
}

export interface TwinMirrorState extends BaseGameState {
  /** まだ選んでいなければ null */
  stage: TwinMirrorStage | null;
  /** コマの位置（ステージが無ければ null） */
  pos: Pair | null;
  /** 各手の前の位置（UNDO 用。古いものから。上限 MAX_HISTORY） */
  history: Pair[];
  /** 今の手数（UNDO で減る） */
  moves: number;
  solved: boolean;
  /** 解いたときの星（1〜3） */
  stars: number;
  /** このステージで使ったヒントの回数 */
  hintsUsed: number;
  /** 直前に頼んだヒント: 最短の 1 手目。"stuck" はここからはゴールへ行けない（やり直すしかない） */
  hint: Direction | "stuck" | null;
  /** 直前に動かした向き（画面の演出用） */
  lastMove: Direction | null;
  /** この部屋で解いた、用意したステージ → いちばん良い星 */
  cleared: Record<string, number>;
}

export type TwinMirrorAction =
  | (BaseGameAction & { type: "SELECT_STAGE"; stageId: string })
  | (BaseGameAction & { type: "MOVE"; direction: Direction })
  | (BaseGameAction & { type: "UNDO" })
  | (BaseGameAction & { type: "RESET" })
  | (BaseGameAction & { type: "HINT" });

export interface TwinMirrorOptions {
  /** 最初から遊ぶステージ（ヘルプの図解など。省略すると部屋に入ってから選ぶ） */
  stageId?: string;
}

export const TwinMirrorActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SELECT_STAGE"), stageId: z.string().min(1).max(64) }),
  z.object({ type: z.literal("MOVE"), direction: z.enum(["up", "down", "left", "right"]) }),
  z.object({ type: z.literal("UNDO") }),
  z.object({ type: z.literal("RESET") }),
  z.object({ type: z.literal("HINT") }),
]);

/** 星: ヒントを使ったら 1、最短手数なら 3、最短の 1.5 倍以内なら 2、それ以外は 1 */
export function starsFor(moves: number, par: number, hintsUsed: number): number {
  if (hintsUsed > 0) return 1;
  if (moves <= par) return 3;
  return moves <= Math.ceil(par * 1.5) ? 2 : 1;
}

/** ステージ集を受け取ってふたご鏡のルールを作る */
export function createTwinMirrorRuleset(
  catalog: TwinMirrorCatalog,
): GameRuleset<TwinMirrorState, TwinMirrorAction, TwinMirrorOptions> {
  const defs = new Map(catalog.stages.map((s) => [s.id, s]));
  const tiers = new Map(catalog.tiers.map((t) => [t.id, t]));

  const isKnownStage = (id: string) =>
    id.startsWith(RANDOM_PREFIX) ? tiers.has(id.slice(RANDOM_PREFIX.length)) : defs.has(id);

  /** id からステージを作る。おまかせは rng で作る。知らない id なら undefined */
  function loadStage(id: string, rng: IGameRNG | undefined): TwinMirrorStage | undefined {
    let tierId: string;
    let parsed;
    if (id.startsWith(RANDOM_PREFIX)) {
      const tier = tiers.get(id.slice(RANDOM_PREFIX.length));
      if (!tier) return undefined;
      tierId = tier.id;
      parsed = generateStage(tier, requireRng(rng, "TwinMirror"));
    } else {
      const def = defs.get(id);
      if (!def) return undefined;
      tierId = def.tier;
      parsed = parseStage(def.rows);
    }
    const par = solve(parsed.board, parsed.start, parsed.goals)?.moves ?? 0;
    return { id, tier: tierId, ...parsed, par };
  }

  function begin(state: TwinMirrorState, stage: TwinMirrorStage): TwinMirrorState {
    return {
      ...state,
      stage,
      pos: stage.start,
      history: [],
      moves: 0,
      solved: false,
      stars: 0,
      hintsUsed: 0,
      hint: null,
      lastMove: null,
    };
  }

  /** その向きに動かすと、どちらかのコマが動くか */
  const moves = (state: TwinMirrorState, dir: Direction) => {
    if (!state.stage || !state.pos) return false;
    const next = step(state.stage.board, state.pos, dir);
    return !samePos(next.a, state.pos.a) || !samePos(next.b, state.pos.b);
  };

  const playable = (state: TwinMirrorState) => !!state.stage && !!state.pos && !state.solved;

  function isValidAction(state: TwinMirrorState, action: TwinMirrorAction): boolean {
    if (state.status !== "PLAYING") return false;
    switch (action.type) {
      case "SELECT_STAGE":
        return isKnownStage(action.stageId);
      case "MOVE":
        return playable(state) && moves(state, action.direction);
      case "UNDO":
        return playable(state) && state.history.length > 0;
      case "RESET":
        return playable(state) && state.moves > 0;
      case "HINT":
        return playable(state);
      default:
        return false;
    }
  }

  return {
    getInitialState(options, rng) {
      const base: TwinMirrorState = {
        status: "WAITING",
        players: { "1": null },
        activePlayers: [],
        stage: null,
        pos: null,
        history: [],
        moves: 0,
        solved: false,
        stars: 0,
        hintsUsed: 0,
        hint: null,
        lastMove: null,
        cleared: {},
      };
      const stage = options?.stageId ? loadStage(options.stageId, rng) : undefined;
      return stage ? begin(base, stage) : base;
    },

    actionSchema: TwinMirrorActionSchema,

    isValidAction,

    explainInvalidAction(state, action) {
      if (state.status !== "PLAYING") return undefined;
      if (action.type === "SELECT_STAGE") {
        return isKnownStage(action.stageId) ? undefined : { code: "UNKNOWN_STAGE" };
      }
      if (!state.stage) return { code: "NO_STAGE" };
      if (state.solved) return { code: "ALREADY_SOLVED" };
      if (action.type === "MOVE" && !moves(state, action.direction)) return { code: "BLOCKED" };
      return undefined;
    },

    reduce(state, action, rng) {
      switch (action.type) {
        case "SELECT_STAGE": {
          const stage = loadStage(action.stageId, rng);
          return stage ? begin(state, stage) : state;
        }
        case "MOVE": {
          const { stage, pos } = state;
          if (!stage || !pos) return state;
          const next = step(stage.board, pos, action.direction);
          const count = state.moves + 1;
          const solved = isSolved(next, stage.goals);
          const stars = solved ? starsFor(count, stage.par, state.hintsUsed) : 0;
          const isDef = defs.has(stage.id);
          const best = Math.max(stars, state.cleared[stage.id] ?? 0);
          return {
            ...state,
            pos: next,
            history: [...state.history, pos].slice(-MAX_HISTORY),
            moves: count,
            solved,
            stars,
            hint: null,
            lastMove: action.direction,
            cleared: solved && isDef ? { ...state.cleared, [stage.id]: best } : state.cleared,
          };
        }
        case "UNDO": {
          const prev = state.history.at(-1);
          if (!prev) return state;
          return {
            ...state,
            pos: prev,
            history: state.history.slice(0, -1),
            moves: state.moves - 1,
            hint: null,
            lastMove: null,
          };
        }
        case "RESET":
          // ヒントを使ったことは、やり直しても消えない
          return state.stage ? { ...begin(state, state.stage), hintsUsed: state.hintsUsed } : state;
        case "HINT": {
          const { stage, pos } = state;
          if (!stage || !pos) return state;
          const found = solve(stage.board, pos, stage.goals);
          return {
            ...state,
            hintsUsed: state.hintsUsed + 1,
            hint: found?.first ?? "stuck",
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
      const candidates: TwinMirrorAction[] = [
        ...catalog.stages.map((s) => ({ type: "SELECT_STAGE" as const, stageId: s.id, playerId })),
        ...catalog.tiers.map((t) => ({
          type: "SELECT_STAGE" as const,
          stageId: randomStageId(t.id),
          playerId,
        })),
        ...DIRECTIONS.map((direction) => ({ type: "MOVE" as const, direction, playerId })),
        { type: "UNDO", playerId },
        { type: "RESET", playerId },
        { type: "HINT", playerId },
      ];
      return candidates.filter((a) => isValidAction(state, a));
    },
  };
}
