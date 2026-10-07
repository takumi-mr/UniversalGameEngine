// 四目並べ（Connect Four）のルール（GameRuleset）。フロントとバックエンドの両方で動くので、SDK 以外に依存しない。
//
// 縦 6 × 横 7 の盤に、交互に列を選んで石を落とす。石はその列のいちばん下の空きマスに入る。
// 縦・横・斜めのどれかに自分の石を 4 つ並べた人の勝ち。盤が埋まったら引き分け。
// 並べる数は部屋を作るときに 3〜6 から選べる（作成時オプション connect。index.ts の createOptions）。
import { z } from "zod";
import type { BaseGameAction, BaseGameState, GameRuleset } from "@takumi-mr/uge-sdk";

export const COLUMNS = 7;
export const ROWS = 6;
/** 並べれば勝ちになる数（既定） */
export const DEFAULT_CONNECT = 4;
/** 部屋作成時に選べる並べる数の範囲 */
export const MIN_CONNECT = 3;
export const MAX_CONNECT = 6;

/** 部屋作成時の options（ホストが createOptions で検証してから渡す） */
export interface ConnectFourOptions {
  connect?: number;
}

/** 着席の席名。state.players のキーになり、盤のマスにも入る */
export type Seat = "1" | "2";
/** 盤のマス。null は空き */
export type Cell = Seat | null;

export interface ConnectFourState extends BaseGameState {
  /** board[row][col]。row 0 がいちばん上、row ROWS-1 がいちばん下 */
  board: Cell[][];
  /** 手番の席 */
  turn: Seat;
  /** 並べれば勝ちになる数。1.0.0 の記録には無いので、無ければ DEFAULT_CONNECT */
  connect?: number;
  /** 直前に置いたマス（盤面で強調する） */
  lastMove?: { row: number; col: number };
  /** 勝った席と、並んだ 4 つのマス（盤面で強調する） */
  winner?: { seat: Seat; cells: { row: number; col: number }[] };
  /** 投了した席 */
  resigned?: Seat;
}

export type ConnectFourAction =
  | (BaseGameAction & { type: "DROP"; col: number })
  | (BaseGameAction & { type: "RESIGN" });

// クライアントから届くアクションの形。playerId / timestamp はサーバーが付けるので含めない
const ConnectFourActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("DROP"),
    col: z
      .number()
      .int()
      .min(0)
      .max(COLUMNS - 1),
  }),
  z.object({ type: z.literal("RESIGN") }),
]);

const other = (seat: Seat): Seat => (seat === "1" ? "2" : "1");

const seatOf = (state: ConnectFourState, playerId: string | undefined): Seat | undefined =>
  (Object.keys(state.players ?? {}) as Seat[]).find((s) => state.players?.[s] === playerId);

/** その列で石が入る行。満杯なら -1 */
export function landingRow(board: Cell[][], col: number): number {
  for (let row = ROWS - 1; row >= 0; row--) {
    if (board[row]![col] === null) return row;
  }
  return -1;
}

const DIRECTIONS = [
  [0, 1], // 横
  [1, 0], // 縦
  [1, 1], // 右下がり
  [1, -1], // 左下がり
] as const;

/** (row, col) に置いた石を含む connect 個以上の並びがあれば、そのマスを返す */
export function findLine(
  board: Cell[][],
  row: number,
  col: number,
  connect = DEFAULT_CONNECT,
): { row: number; col: number }[] | null {
  const seat = board[row]![col];
  if (!seat) return null;
  for (const [dr, dc] of DIRECTIONS) {
    const cells = [{ row, col }];
    // 置いたマスから両方向に同じ席の石をたどる
    for (const sign of [1, -1]) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (r >= 0 && r < ROWS && c >= 0 && c < COLUMNS && board[r]![c] === seat) {
        cells.push({ row: r, col: c });
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (cells.length >= connect) return cells;
  }
  return null;
}

const isFull = (board: Cell[][]) => board[0]!.every((cell) => cell !== null);

export const ConnectFourRuleset: GameRuleset<
  ConnectFourState,
  ConnectFourAction,
  ConnectFourOptions
> = {
  getInitialState: (options) => ({
    status: "WAITING",
    players: { "1": null, "2": null },
    activePlayers: [],
    board: Array.from({ length: ROWS }, () => Array<Cell>(COLUMNS).fill(null)),
    turn: "1",
    connect: options?.connect ?? DEFAULT_CONNECT,
  }),

  // 乱数を使わない（フロントはシードの入力欄を出さない）
  usesRng: false,
  actionSchema: ConnectFourActionSchema,

  isValidAction: (state, action) => {
    if (state.status !== "PLAYING") return false;
    const seat = seatOf(state, action.playerId);
    if (!seat) return false;
    if (action.type === "RESIGN") return true;
    return seat === state.turn && landingRow(state.board, action.col) >= 0;
  },

  // 純粋関数: state を書き換えず新しい状態を返す（盤は行ごとに作り直す）
  reduce: (state, action) => {
    if (action.type === "RESIGN") {
      return { ...state, resigned: seatOf(state, action.playerId), activePlayers: [] };
    }
    const row = landingRow(state.board, action.col);
    const board = state.board.map((cells, r) =>
      r === row ? cells.map((cell, c) => (c === action.col ? state.turn : cell)) : cells,
    );
    const line = findLine(board, row, action.col, state.connect ?? DEFAULT_CONNECT);
    const turn = other(state.turn);
    const next = state.players?.[turn];
    return {
      ...state,
      board,
      turn,
      lastMove: { row, col: action.col },
      ...(line ? { winner: { seat: state.turn, cells: line } } : {}),
      activePlayers: line || isFull(board) || !next ? [] : [next],
    };
  },

  checkWinCondition: (state) => {
    const winnerSeat = state.winner?.seat ?? (state.resigned ? other(state.resigned) : undefined);
    if (winnerSeat) {
      const winnerId = state.players?.[winnerSeat] ?? undefined;
      return {
        isFinished: true,
        winnerIds: winnerId ? [winnerId] : [],
        message: `${winnerId ?? `Player ${winnerSeat}`} wins`,
      };
    }
    if (isFull(state.board)) return { isFinished: true, winnerIds: [], message: "Draw" };
    return { isFinished: false };
  },

  applyWinResult: (state, result) => ({
    ...state,
    status: "FINISHED",
    activePlayers: [],
    message: result.message,
  }),

  // AI・強化学習・盤面の「押せるか」判定に使う。手番の人にだけ、置ける列を返す（投了は含めない）
  getLegalActions: (state, playerId) => {
    if (state.status !== "PLAYING" || state.winner) return [];
    if (seatOf(state, playerId) !== state.turn) return [];
    const drops: ConnectFourAction[] = [];
    for (let col = 0; col < COLUMNS; col++) {
      if (landingRow(state.board, col) >= 0) drops.push({ type: "DROP", col, playerId });
    }
    return drops;
  },
};
