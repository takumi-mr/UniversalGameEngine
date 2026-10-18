// ルール（GameRuleset）。フロントとバックエンドの両方で動くので、@engine/sdk 以外のエンジン実装・UI に依存しない。
//
// 雛形のゲーム: すべり石（1 人用パズル）。石を上下左右に押すと、壁か別の石に当たるまで滑る。
// 全部の的（x）に石を載せたらクリア。少ない手数で解くほど星が多い。
//
// 1 人用パズルの書き方の例:
//   - ルールはステージ集を受け取るだけ（createSlideRuleset(stages)）。ステージは puzzles/stages.ts に別に持つ
//   - 部屋は終わらない（checkWinCondition は常に未決着）。解いたら SELECT で次のステージへ進み、星を state.cleared に残す
//   - 手は MOVE { from, to }（石のマス → 止まるマス）にすると、画面は useSelectAndMove で動かせる
import { z } from "zod";
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk";

/** ステージの定義（puzzles/stages.ts）。rows は # = 壁、. = 床、o = 石、x = 的、@ = 的の上の石 */
export interface SlideStageDef {
  id: string;
  /** 難しさの段（画面で見出しにする。やさしい順に並べる） */
  tier: string;
  rows: string[];
  /** 最短の手数（星の基準。テストが解いて確かめる） */
  par: number;
}

/** 遊んでいるステージ（rows を読んだもの） */
export interface SlideStage {
  id: string;
  width: number;
  height: number;
  /** マスごとの壁（index = y * width + x） */
  walls: boolean[];
  targets: number[];
  par: number;
}

export interface SlideState extends BaseGameState {
  /** 遊んでいるステージ。選ぶ前は null */
  stage: SlideStage | null;
  /** 石のあるマス（小さい順） */
  stones: number[];
  /** これまでの石の並び（一手戻す用） */
  past: number[][];
  moves: number;
  solved: boolean;
  /** ステージごとの一番よい星の数（1〜3）。部屋の中で続けて遊ぶ間の記録 */
  cleared: Record<string, number>;
}

export type SlideAction =
  | (BaseGameAction & { type: "SELECT"; stageId: string })
  | (BaseGameAction & { type: "MOVE"; from: number; to: number })
  | (BaseGameAction & { type: "UNDO" })
  | (BaseGameAction & { type: "RESET" });

export interface SlideOptions {
  /** 最初に遊ぶステージ（省くと最初のステージ） */
  stageId?: string;
}

/** 盤の最大のマスの数（スキーマの上限） */
export const MAX_CELLS = 400;

// クライアントから届くアクションの形。playerId / timestamp はサーバーが付けるので含めない
const SlideActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SELECT"), stageId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal("MOVE"),
    from: z
      .number()
      .int()
      .min(0)
      .max(MAX_CELLS - 1),
    to: z
      .number()
      .int()
      .min(0)
      .max(MAX_CELLS - 1),
  }),
  z.object({ type: z.literal("UNDO") }),
  z.object({ type: z.literal("RESET") }),
]);

/** 定義の rows を読む */
export function parseStage(def: SlideStageDef): { stage: SlideStage; stones: number[] } {
  const height = def.rows.length;
  const width = Math.max(...def.rows.map((r) => r.length));
  const walls: boolean[] = [];
  const targets: number[] = [];
  const stones: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ch = def.rows[y]![x] ?? "#";
      const i = y * width + x;
      walls.push(ch === "#");
      if (ch === "x" || ch === "@") targets.push(i);
      if (ch === "o" || ch === "@") stones.push(i);
    }
  }
  return { stage: { id: def.id, width, height, walls, targets, par: def.par }, stones };
}

const DIRECTIONS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
] as const;

/** from の石を (dx, dy) へ押したときに止まるマス。動けなければ from */
export function slideTo(
  stage: SlideStage,
  stones: readonly number[],
  from: number,
  dx: number,
  dy: number,
) {
  let x = from % stage.width;
  let y = Math.floor(from / stage.width);
  for (;;) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= stage.width || ny >= stage.height) break;
    const next = ny * stage.width + nx;
    if (stage.walls[next] || stones.includes(next)) break;
    x = nx;
    y = ny;
  }
  return y * stage.width + x;
}

/** 動かせる手（石ごとに、動ける向きの止まるマス） */
export function slideMoves(stage: SlideStage, stones: readonly number[]) {
  const moves: { from: number; to: number }[] = [];
  for (const from of stones) {
    for (const [dx, dy] of DIRECTIONS) {
      const to = slideTo(stage, stones, from, dx, dy);
      if (to !== from) moves.push({ from, to });
    }
  }
  return moves;
}

export const isSolved = (stage: SlideStage, stones: readonly number[]) =>
  stage.targets.every((t) => stones.includes(t));

/** 星の数: 最短なら 3、2 手多いまで 2、それより多ければ 1 */
export const starsFor = (moves: number, par: number) =>
  moves <= par ? 3 : moves <= par + 2 ? 2 : 1;

/** ステージ集からルールを作る（ルールとステージを分けておくと、ステージを足すだけで遊べる量が増える） */
export function createSlideRuleset(
  stages: readonly SlideStageDef[],
): GameRuleset<SlideState, SlideAction, SlideOptions> {
  const defs = new Map(stages.map((s) => [s.id, s]));

  /** ステージを始めた状態 */
  const begin = (state: SlideState, def: SlideStageDef): SlideState => {
    const { stage, stones } = parseStage(def);
    return { ...state, stage, stones, past: [], moves: 0, solved: false };
  };

  const playable = (state: SlideState) =>
    state.status === "PLAYING" && !!state.stage && !state.solved;

  return {
    getInitialState: (options) => {
      const empty: SlideState = {
        status: "WAITING",
        // 1 人用。席は 1 つ（組み込みの JOIN で座り、START で始まる）
        players: { "1": null },
        activePlayers: [],
        stage: null,
        stones: [],
        past: [],
        moves: 0,
        solved: false,
        cleared: {},
      };
      const def = defs.get(options?.stageId ?? "") ?? stages[0];
      return def ? begin(empty, def) : empty;
    },

    // 乱数を使わないゲームは false（フロントがシード入力欄を出さない）
    usesRng: false,
    actionSchema: SlideActionSchema,

    isValidAction: (state, action) => {
      if (state.status !== "PLAYING") return false;
      switch (action.type) {
        case "SELECT":
          return defs.has(action.stageId);
        case "MOVE":
          return (
            playable(state) &&
            slideMoves(state.stage!, state.stones).some(
              (m) => m.from === action.from && m.to === action.to,
            )
          );
        case "UNDO":
          return playable(state) && state.past.length > 0;
        case "RESET":
          return !!state.stage && state.moves > 0;
      }
    },

    // 純粋関数: state を書き換えず新しい状態を返す（開発・テスト時は state が freeze される）
    reduce: (state, action) => {
      switch (action.type) {
        case "SELECT":
          return begin(state, defs.get(action.stageId)!);
        case "MOVE": {
          const stage = state.stage!;
          const stones = state.stones
            .map((s) => (s === action.from ? action.to : s))
            .sort((a, b) => a - b);
          const moves = state.moves + 1;
          const solved = isSolved(stage, stones);
          const stars = solved ? starsFor(moves, stage.par) : 0;
          return {
            ...state,
            stones,
            past: [...state.past, state.stones],
            moves,
            solved,
            cleared: solved
              ? { ...state.cleared, [stage.id]: Math.max(stars, state.cleared[stage.id] ?? 0) }
              : state.cleared,
          };
        }
        case "UNDO":
          return {
            ...state,
            stones: state.past[state.past.length - 1]!,
            past: state.past.slice(0, -1),
            moves: state.moves - 1,
          };
        case "RESET":
          return begin(state, defs.get(state.stage!.id)!);
      }
    },

    // 1 人で次々にステージを解く部屋なので、解いても部屋は終わらない
    checkWinCondition: () => ({ isFinished: false }),

    // 拒否した手の理由（省略可）。文言は messages の rejections.<code>
    explainInvalidAction: (state, action) =>
      action.type === "MOVE" && state.solved ? { code: "ALREADY_SOLVED" } : undefined,

    // AI・ヒント・画面の「押せるか」判定に使う
    getLegalActions: (state, playerId) => {
      if (state.status !== "PLAYING") return [];
      const actions: SlideAction[] = stages.map((s) => ({
        type: "SELECT",
        stageId: s.id,
        playerId,
      }));
      if (!state.stage) return actions;
      if (!state.solved) {
        for (const m of slideMoves(state.stage, state.stones))
          actions.push({ type: "MOVE", ...m, playerId });
        if (state.past.length > 0) actions.push({ type: "UNDO", playerId });
      }
      if (state.moves > 0) actions.push({ type: "RESET", playerId });
      return actions;
    },
  };
}
