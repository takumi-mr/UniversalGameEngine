// ルール（GameRuleset）。フロントとバックエンドの両方で動くので、@engine/sdk 以外のエンジン実装・UI に依存しない。
//
// 雛形のゲーム: 五目並べ（9×9、2 人）。交互に石を置き、縦・横・斜めに 5 つ以上並べた人の勝ち。盤が埋まれば引き分け。
// この雛形の見どころはルールではなく画面（board.ts）: Vue を使わず、Canvas 2D に直接描く。
import { z } from "zod";
import { defineFlowRuleset, type FlowState } from "@engine/sdk";

/** 盤の一辺と、並べる数 */
export const SIZE = 9;
export const CELLS = SIZE * SIZE;
export const LINE = 5;

export type GomokuSeat = "1" | "2";
export const SEATS: readonly GomokuSeat[] = ["1", "2"];

export interface GomokuState extends FlowState {
  /** 交点ごとの石（席）。空きは null。index = y * SIZE + x */
  board: (GomokuSeat | null)[];
  /** 直前に置いた交点（画面で印を付ける） */
  last: number | null;
  /** 5 つ並んだ交点（勝ったときに画面で強調する） */
  line: number[];
  resigned?: GomokuSeat;
}

export type GomokuAction =
  | { type: "PLACE"; cell: number; playerId?: string; timestamp?: number }
  | { type: "RESIGN"; playerId?: string; timestamp?: number };

// クライアントから届くアクションの形。playerId / timestamp はサーバーが付けるので含めない
const GomokuActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("PLACE"),
    cell: z
      .number()
      .int()
      .min(0)
      .max(CELLS - 1),
  }),
  z.object({ type: z.literal("RESIGN") }),
]);

export const seatOf = (state: GomokuState, playerId: string | undefined): GomokuSeat | undefined =>
  SEATS.find((s) => state.players?.[s] === playerId);

const other = (seat: GomokuSeat): GomokuSeat => (seat === "1" ? "2" : "1");

/** cell を通る、seat の石が LINE 個以上並んだ列（無ければ空） */
export function lineThrough(board: readonly (GomokuSeat | null)[], cell: number): number[] {
  const seat = board[cell];
  if (!seat) return [];
  const x0 = cell % SIZE;
  const y0 = Math.floor(cell / SIZE);
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ] as const) {
    const cells = [cell];
    for (const sign of [1, -1]) {
      for (let k = 1; ; k++) {
        const x = x0 + dx * k * sign;
        const y = y0 + dy * k * sign;
        if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || board[y * SIZE + x] !== seat) break;
        cells.push(y * SIZE + x);
      }
    }
    if (cells.length >= LINE) return cells.sort((a, b) => a - b);
  }
  return [];
}

export const GomokuRuleset = defineFlowRuleset<GomokuState, GomokuAction>({
  // 初期状態（flow はヘルパーが足す）。乱数は使わない
  setup: () => ({
    status: "WAITING",
    players: { "1": null, "2": null },
    activePlayers: [],
    board: Array.from({ length: CELLS }, () => null),
    last: null,
    line: [],
  }),
  usesRng: false,
  actionSchema: GomokuActionSchema,

  // 1 手番に 1 手。席順（"1" = 黒 → "2" = 白）に交代する
  turn: { maxMoves: 1 },

  moves: {
    PLACE: {
      isValid: (state, action) => state.board[action.cell] === null,
      enumerate: (state) =>
        state.board.flatMap((stone, cell) =>
          stone === null ? [{ type: "PLACE" as const, cell }] : [],
        ),
      apply: (state, action, ctx) => {
        const board = [...state.board];
        board[action.cell] = seatOf(state, ctx.playerId)!;
        return { ...state, board, last: action.cell, line: lineThrough(board, action.cell) };
      },
    },
    // 手番でなくても投了できる。enumerate を書かないので AI の候補には入らない
    RESIGN: {
      anytime: true,
      apply: (state, _action, ctx) => ({ ...state, resigned: seatOf(state, ctx.playerId) }),
    },
  },

  // 拒否した手の理由（省略可）。文言は messages の rejections.<code>
  explainInvalidAction: (state, action) =>
    action.type === "PLACE" && state.board[action.cell] !== null ? { code: "OCCUPIED" } : undefined,

  // 状態だけから判定する（status を見ない）
  checkWinCondition: (state) => {
    const winner = state.resigned
      ? other(state.resigned)
      : state.line.length > 0 && state.last !== null
        ? state.board[state.last]
        : null;
    if (winner) {
      const id = state.players?.[winner] ?? undefined;
      return { isFinished: true, winnerIds: id ? [id] : [], message: `${id ?? winner} wins` };
    }
    if (state.board.every((stone) => stone !== null)) {
      return { isFinished: true, winnerIds: [], message: "Draw" };
    }
    return { isFinished: false };
  },
});
