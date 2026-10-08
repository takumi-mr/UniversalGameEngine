// ルール（GameRuleset）。フロントとバックエンドの両方で動くので、@engine/sdk 以外のエンジン実装・UI に依存しない。
//
// 雛形のゲーム: 石取り（Nim）。山から交互に 1〜3 個取り、最後の 1 個を取った人の勝ち。
import { z } from "zod";
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk";

/** 着席の席名。state.players のキーになる */
export type NimSeat = "1" | "2";

export interface NimState extends BaseGameState {
  /** 残りの石の数 */
  stones: number;
  /** 手番の席 */
  turn: NimSeat;
  /** 最後に石を取ったプレイヤー（= 勝者候補） */
  lastTaker?: string;
}

export type NimAction =
  | (BaseGameAction & { type: "TAKE"; count: number })
  | (BaseGameAction & { type: "RESIGN" });

/** 1 手で取れる最大数 */
export const MAX_TAKE = 3;
const DEFAULT_STONES = 15;

// クライアントから届くアクションの形。playerId / timestamp はサーバーが付けるので含めない
const NimActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("TAKE"), count: z.number().int().min(1).max(MAX_TAKE) }),
  z.object({ type: z.literal("RESIGN") }),
]);

const seatOf = (state: NimState, playerId: string | undefined): NimSeat | undefined =>
  (Object.keys(state.players ?? {}) as NimSeat[]).find((s) => state.players?.[s] === playerId);

const other = (seat: NimSeat): NimSeat => (seat === "1" ? "2" : "1");

export const NimRuleset: GameRuleset<NimState, NimAction> = {
  // 作成時オプション。部屋を作るときにプレイヤーが選べるようにするには、index.ts の createOptions にも書く
  // （書いていないキーはホストが捨てる）
  getInitialState: (options) => {
    const stones = typeof options?.stones === "number" ? options.stones : DEFAULT_STONES;
    return {
      status: "WAITING",
      players: { "1": null, "2": null },
      activePlayers: [],
      stones,
      turn: "1",
    };
  },

  // 乱数を使わないゲームは false（フロントがシード入力欄を出さない）
  usesRng: false,
  actionSchema: NimActionSchema,

  isValidAction: (state, action) => {
    if (state.status !== "PLAYING") return false;
    const seat = seatOf(state, action.playerId);
    if (!seat) return false;
    if (action.type === "RESIGN") return true;
    return (
      seat === state.turn && action.count >= 1 && action.count <= Math.min(MAX_TAKE, state.stones)
    );
  },

  // 純粋関数: state を書き換えず新しい状態を返す（開発・テスト時は state が freeze される）
  reduce: (state, action) => {
    if (action.type === "RESIGN") {
      const loser = seatOf(state, action.playerId)!;
      const winner = state.players?.[other(loser)] ?? undefined;
      return { ...state, stones: 0, lastTaker: winner, activePlayers: [] };
    }
    const turn = other(state.turn);
    const next = state.players?.[turn];
    return {
      ...state,
      stones: state.stones - action.count,
      lastTaker: action.playerId,
      turn,
      activePlayers: next ? [next] : [],
    };
  },

  checkWinCondition: (state) => {
    if (state.stones > 0) return { isFinished: false };
    return {
      isFinished: true,
      winnerIds: state.lastTaker ? [state.lastTaker] : [],
      message: state.lastTaker ? `${state.lastTaker} wins` : "Draw",
    };
  },

  applyWinResult: (state, result) => ({
    ...state,
    status: "FINISHED",
    activePlayers: [],
    message: result.message,
  }),

  // 拒否した手の理由（省略可）。文言は messages の rejections.<code>。手番・着席はホストの共通の理由になる
  explainInvalidAction: (state, action) =>
    action.type === "TAKE" && action.count > state.stones
      ? { code: "TOO_MANY", params: { stones: state.stones } }
      : undefined,

  // AI・強化学習・UI の「押せるか」判定に使う。手番の人にだけ返す
  getLegalActions: (state, playerId) => {
    if (state.status !== "PLAYING" || seatOf(state, playerId) !== state.turn) return [];
    const takes: NimAction[] = [];
    for (let count = 1; count <= Math.min(MAX_TAKE, state.stones); count++) {
      takes.push({ type: "TAKE", count, playerId });
    }
    return takes;
  },
};
