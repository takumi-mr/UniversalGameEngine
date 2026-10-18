// ルール（GameRuleset）。フロントとバックエンドの両方で動くので、@engine/sdk 以外のエンジン実装・UI に依存しない。
//
// 雛形のゲーム: ブレイクスルー（6×6、2 人）。手前の 2 列に並べた駒を、1 マスずつ前か斜め前へ進める。
// 斜め前に相手の駒があれば取れる（真っすぐ前には進むだけで、取れない）。相手の陣地の一番奥に駒を進めた人の勝ち。
// 相手の駒を全部取る・相手が動けなくなるのも勝ち。
//
// 盤上で駒を動かすゲームの書き方の例:
//   - 盤は 1 次元の配列（index = y * SIZE + x）。手は「どこから（from）どこへ（to）」の MOVE
//     → 画面は SDK の useSelectAndMove が合法手だけから「駒を選ぶ → 行き先を光らせる → 動かす」を扱う
//   - 手番は defineFlowRuleset に任せる（1 手番に 1 手。席順に交代）
//   - 強化学習・外部ボット用の変換（tensorAdapter.ts）は、どちらの席でも「自分が下から上へ進む」向きに揃える
import { z } from "zod";
import { defineFlowRuleset, type FlowState } from "@engine/sdk";

/** 盤の一辺 */
export const SIZE = 6;
export const CELLS = SIZE * SIZE;

/** 席。"1" は下から上へ（y が減る向き）、"2" は上から下へ進む */
export type BreakthroughSeat = "1" | "2";
export const SEATS: readonly BreakthroughSeat[] = ["1", "2"];

export interface BreakthroughState extends FlowState {
  /** マスごとの駒（席）。空きは null */
  board: (BreakthroughSeat | null)[];
  /** 直前の手（画面で強調する） */
  lastMove?: { from: number; to: number; seat: BreakthroughSeat; captured: boolean };
  /** 投了した席 */
  resigned?: BreakthroughSeat;
}

export type BreakthroughAction =
  | { type: "MOVE"; from: number; to: number; playerId?: string; timestamp?: number }
  | { type: "RESIGN"; playerId?: string; timestamp?: number };

// クライアントから届くアクションの形。playerId / timestamp はサーバーが付けるので含めない
const BreakthroughActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("MOVE"),
    from: z
      .number()
      .int()
      .min(0)
      .max(CELLS - 1),
    to: z
      .number()
      .int()
      .min(0)
      .max(CELLS - 1),
  }),
  z.object({ type: z.literal("RESIGN") }),
]);

export const xOf = (index: number) => index % SIZE;
export const yOf = (index: number) => Math.floor(index / SIZE);
export const other = (seat: BreakthroughSeat): BreakthroughSeat => (seat === "1" ? "2" : "1");
/** 前の向き（y の増え方） */
export const forward = (seat: BreakthroughSeat) => (seat === "1" ? -1 : 1);
/** その席がたどり着けば勝ちになる行 */
const goalRow = (seat: BreakthroughSeat) => (seat === "1" ? 0 : SIZE - 1);

export const seatOf = (
  state: BreakthroughState,
  playerId: string | undefined,
): BreakthroughSeat | undefined => SEATS.find((s) => state.players?.[s] === playerId);

/** 初期配置: 上の 2 列に "2"、下の 2 列に "1" */
export const initialBoard = (): (BreakthroughSeat | null)[] =>
  Array.from({ length: CELLS }, (_, i) => (yOf(i) < 2 ? "2" : yOf(i) >= SIZE - 2 ? "1" : null));

/** seat の駒の動ける手（from → to）。盤の外・自分の駒・真っすぐ前の相手の駒には進めない */
export const movesOf = (
  board: readonly (BreakthroughSeat | null)[],
  seat: BreakthroughSeat,
): { from: number; to: number }[] => {
  const moves: { from: number; to: number }[] = [];
  board.forEach((piece, from) => {
    if (piece !== seat) return;
    const y = yOf(from) + forward(seat);
    if (y < 0 || y >= SIZE) return;
    for (const dx of [-1, 0, 1]) {
      const x = xOf(from) + dx;
      if (x < 0 || x >= SIZE) continue;
      const to = y * SIZE + x;
      const target = board[to];
      if (target === seat) continue;
      // 真っすぐ前は空きのときだけ、斜め前は空きか相手の駒（取る）
      if (dx === 0 && target !== null) continue;
      moves.push({ from, to });
    }
  });
  return moves;
};

export const BreakthroughRuleset = defineFlowRuleset<BreakthroughState, BreakthroughAction>({
  // 初期状態（flow はヘルパーが足す）。乱数は使わない
  setup: () => ({
    status: "WAITING",
    players: { "1": null, "2": null },
    activePlayers: [],
    board: initialBoard(),
  }),
  // 乱数を使わないゲームは false（フロントがシード入力欄を出さない）
  usesRng: false,
  actionSchema: BreakthroughActionSchema,

  // 1 手番に 1 手。席順（"1" → "2"）に交代する
  turn: { maxMoves: 1 },

  moves: {
    MOVE: {
      isValid: (state, action, ctx) => {
        const seat = seatOf(state, ctx.playerId);
        return (
          !!seat &&
          movesOf(state.board, seat).some((m) => m.from === action.from && m.to === action.to)
        );
      },
      enumerate: (state, playerId) => {
        const seat = seatOf(state, playerId);
        return seat ? movesOf(state.board, seat).map((m) => ({ type: "MOVE" as const, ...m })) : [];
      },
      // 純粋関数: state を書き換えず新しい状態を返す（開発・テスト時は state が freeze される）
      apply: (state, action, ctx) => {
        const seat = seatOf(state, ctx.playerId)!;
        const board = [...state.board];
        const captured = board[action.to] === other(seat);
        board[action.to] = seat;
        board[action.from] = null;
        return { ...state, board, lastMove: { from: action.from, to: action.to, seat, captured } };
      },
    },
    // 手番でなくても投了できる。enumerate を書かないので AI の候補には入らない
    RESIGN: {
      anytime: true,
      apply: (state, _action, ctx) => ({ ...state, resigned: seatOf(state, ctx.playerId) }),
    },
  },

  // 拒否した手の理由（省略可）。文言は messages の rejections.<code>
  explainInvalidAction: (state, action) => {
    if (action.type !== "MOVE") return undefined;
    const seat = seatOf(state, action.playerId);
    if (!seat || state.board[action.from] !== seat) return { code: "NOT_YOUR_PIECE" };
    if (xOf(action.to) === xOf(action.from) && state.board[action.to] !== null) {
      return { code: "BLOCKED" };
    }
    return undefined;
  },

  // 状態だけから判定する（status を見ない）
  checkWinCondition: (state) => {
    const winner = (seat: BreakthroughSeat) => {
      const id = state.players?.[seat] ?? undefined;
      return { isFinished: true, winnerIds: id ? [id] : [], message: `${id ?? seat} wins` };
    };
    if (state.resigned) return winner(other(state.resigned));
    for (const seat of SEATS) {
      const row = goalRow(seat);
      if (state.board.some((piece, i) => piece === seat && yOf(i) === row)) return winner(seat);
      if (!state.board.includes(other(seat))) return winner(seat);
    }
    // 直前に指した人の相手が動けなければ、指した人の勝ち（手番のプレイヤーには必ず合法手がある）
    const mover = state.lastMove?.seat;
    if (mover && movesOf(state.board, other(mover)).length === 0) return winner(mover);
    return { isFinished: false };
  },
});
