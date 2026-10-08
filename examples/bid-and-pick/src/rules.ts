// せり取り（Bid & Pick）のルール。SDK のターン・フェーズのヘルパー（defineFlowRuleset）で書いている。
// フロントとバックエンドの両方で動くので、SDK と zod 以外に依存しない。
//
// 2 人が同じ手札（1〜N の数字札）を持ち、N ラウンド遊ぶ。各ラウンドは 2 つのフェーズからなる:
//   1. 入札（bid）  : 賞品の札が 2 枚めくられ、2 人が同時に手札を 1 枚ずつ伏せて出す（同時手番）
//   2. 選択（pick） : 大きい数字を出した人が賞品を 1 枚選び、残りの 1 枚は相手のもの（勝った人だけの手番）
// 同じ数字なら賞品は 2 枚とも捨てて選択を飛ばす。出した札は戻らない。N ラウンド後に賞品の合計が多い人の勝ち。
//
// ヘルパーが受け持つもの: 開始・activePlayers・同時手番（全員が出し終えるまで待つ）・フェーズの切り替え。
// ここに書くのは、手ごとの「合法か（isValid）」「状態がどう変わるか（apply）」「AI 用の候補（enumerate）」と、
// フェーズの始まり・終わりの処理（賞品をめくる・入札を開く）だけ。
import { z } from "zod";
import {
  createSecret,
  defineFlowRuleset,
  requireRng,
  type FlowState,
  type IGameRNG,
  type Secret,
  type TurnOrder,
} from "@takumi-mr/uge-sdk";

/** 手札の枚数（= ラウンド数）の既定と、部屋作成時に選べる範囲 */
export const DEFAULT_HAND_SIZE = 5;
export const MIN_HAND_SIZE = 3;
export const MAX_HAND_SIZE = 8;

export interface BidAndPickOptions {
  handSize?: number;
}

/** 着席の席名。state.players のキー */
export type Seat = "1" | "2";
export const SEATS: readonly Seat[] = ["1", "2"];

/** 直前のラウンドの結果（全員に見える） */
export interface RoundResult {
  /** 出した札 */
  bids: Record<Seat, number>;
  /** 大きい札を出した席。同じなら null（賞品は捨てる） */
  winner: Seat | null;
  /** めくられていた賞品 */
  prizes: number[];
  /** 選んだ賞品（winner があるときだけ） */
  picked?: number;
}

export interface BidAndPickState extends FlowState {
  handSize: number;
  /** 残りの手札（相手の手札も公開: 何を出したかは結果で分かるので） */
  hands: Record<Seat, number[]>;
  /** 賞品の山。並び順を知ると有利なので、誰にも見せない */
  deck: Secret<number[]>;
  /** 山の残り枚数（deck は伏せてあるので、枚数だけ公開する） */
  deckCount: number;
  /** めくられている賞品（2 枚。選択が終わると空） */
  offer: number[];
  /** 伏せて出した札。出した本人にだけ見える（相手には "?"） */
  bids: Partial<Record<Seat, Secret<number>>>;
  /** 取った賞品 */
  taken: Record<Seat, number[]>;
  /** 何ラウンド目か（1 始まり） */
  round: number;
  lastRound?: RoundResult;
  resigned?: Seat;
}

export type BidAndPickAction =
  | { type: "BID"; card: number; playerId?: string; timestamp?: number }
  | { type: "PICK"; index: number; playerId?: string; timestamp?: number }
  | { type: "RESIGN"; playerId?: string; timestamp?: number };

// クライアントから届くアクションの形。playerId / timestamp はサーバーが付けるので含めない
const BidAndPickActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("BID"),
    card: z.number().int().min(1).max(MAX_HAND_SIZE),
  }),
  z.object({ type: z.literal("PICK"), index: z.number().int().min(0).max(1) }),
  z.object({ type: z.literal("RESIGN") }),
]);

export const other = (seat: Seat): Seat => (seat === "1" ? "2" : "1");

export const seatOf = (state: BidAndPickState, playerId: string | undefined): Seat | undefined =>
  SEATS.find((s) => state.players?.[s] === playerId);

const sum = (cards: number[]) => cards.reduce((a, b) => a + b, 0);
export const scoreOf = (state: BidAndPickState, seat: Seat) => sum(state.taken[seat]);

/** 1..n の札 */
const cardsUpTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** フィッシャー–イェーツ。乱数はエンジンが渡すものだけを使う（Math.random は使わない） */
function shuffle<T>(items: T[], rng: IGameRNG): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = rng.nextInt(0, i);
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/** 入札が始まるとき: 賞品を 2 枚めくる（前のラウンドの選択・捨て札が済んで offer が空のとき） */
const revealPrizes = (state: BidAndPickState): BidAndPickState => {
  if (state.offer.length > 0 || state.deckCount === 0) return state;
  const deck = state.deck.value;
  return {
    ...state,
    offer: deck.slice(0, 2),
    deck: createSecret(deck.slice(2), []),
    deckCount: deck.length - 2,
  };
};

/** 入札が終わるとき: 札を開いて勝ち負けを決め、出した札を手札から除く */
const openBids = (state: BidAndPickState): BidAndPickState => {
  const bids = {
    "1": state.bids["1"]!.value,
    "2": state.bids["2"]!.value,
  } satisfies Record<Seat, number>;
  const winner: Seat | null = bids["1"] === bids["2"] ? null : bids["1"] > bids["2"] ? "1" : "2";
  return {
    ...state,
    hands: {
      "1": state.hands["1"].filter((c) => c !== bids["1"]),
      "2": state.hands["2"].filter((c) => c !== bids["2"]),
    },
    bids: {},
    // 同じ数字なら賞品は 2 枚とも捨てる（選択は飛ばす）
    offer: winner ? state.offer : [],
    lastRound: { bids, winner, prizes: state.offer },
    round: winner ? state.round : state.round + 1,
  };
};

/** 選択フェーズの手番は、入札に勝った人だけ（1 手番で終わる） */
const roundWinnerOnly: TurnOrder<BidAndPickState> = {
  first: (state, flow) => {
    const winner = state.lastRound?.winner;
    const playerId = winner ? state.players?.[winner] : undefined;
    return Math.max(0, flow.playOrder.indexOf(playerId ?? ""));
  },
  // 次の手番は無い: 選び終えたらフェーズを終え、次のラウンドの入札へ
  next: () => undefined,
};

export const BidAndPickRuleset = defineFlowRuleset<
  BidAndPickState,
  BidAndPickAction,
  BidAndPickOptions
>({
  // 初期状態（flow はヘルパーが足す）。賞品の山は 1..N を 2 組まぜたもの（1 ラウンドに 2 枚使う）
  setup: (options, rng) => {
    const handSize = options?.handSize ?? DEFAULT_HAND_SIZE;
    const deck = shuffle([...cardsUpTo(handSize), ...cardsUpTo(handSize)], requireRng(rng));
    return {
      status: "WAITING",
      players: { "1": null, "2": null },
      activePlayers: [],
      handSize,
      hands: { "1": cardsUpTo(handSize), "2": cardsUpTo(handSize) },
      deck: createSecret(deck, []),
      deckCount: deck.length,
      offer: [],
      bids: {},
      taken: { "1": [], "2": [] },
      round: 1,
    };
  },
  actionSchema: BidAndPickActionSchema,

  // どのフェーズでも指せる手。anytime なので手番でなくても投了できる。
  // enumerate を書かないので AI の候補には入らない
  moves: {
    RESIGN: {
      anytime: true,
      apply: (state, _action, ctx) => ({ ...state, resigned: seatOf(state, ctx.playerId) }),
    },
  },

  phases: {
    // 1. 入札: 2 人が同時に 1 枚ずつ出す。出し終えた人から手番を外し、2 人そろうとフェーズを終える
    bid: {
      turn: { active: "all" },
      onBegin: revealPrizes,
      moves: {
        BID: {
          isValid: (state, action, ctx) => {
            const seat = seatOf(state, ctx.playerId);
            return !!seat && state.hands[seat].includes(action.card);
          },
          enumerate: (state, playerId) => {
            const seat = seatOf(state, playerId);
            return seat ? state.hands[seat].map((card) => ({ type: "BID" as const, card })) : [];
          },
          // 出した札は本人にだけ見える Secret にする（相手・観戦者には "?"）
          apply: (state, action, ctx) => {
            const seat = seatOf(state, ctx.playerId)!;
            return {
              ...state,
              bids: { ...state.bids, [seat]: createSecret(action.card, [ctx.playerId], "?") },
            };
          },
        },
      },
      endIf: (state) => SEATS.every((seat) => state.bids[seat] !== undefined),
      onEnd: openBids,
      // 同じ数字なら賞品を捨てたので、選択を飛ばして次のラウンドの入札へ
      next: (state) => (state.lastRound?.winner ? "pick" : "bid"),
    },

    // 2. 選択: 入札に勝った人が賞品を 1 枚選び、残りは相手のもの
    pick: {
      turn: { order: roundWinnerOnly, maxMoves: 1 },
      moves: {
        PICK: {
          isValid: (state, action) => action.index < state.offer.length,
          enumerate: (state) => state.offer.map((_, index) => ({ type: "PICK" as const, index })),
          apply: (state, action, ctx) => {
            const seat = seatOf(state, ctx.playerId)!;
            const picked = state.offer[action.index]!;
            const rest = state.offer.filter((_, i) => i !== action.index);
            return {
              ...state,
              taken: {
                ...state.taken,
                [seat]: [...state.taken[seat], picked],
                [other(seat)]: [...state.taken[other(seat)], ...rest],
              } as Record<Seat, number[]>,
              offer: [],
              lastRound: state.lastRound && { ...state.lastRound, picked },
              round: state.round + 1,
            };
          },
        },
      },
      next: "bid",
    },
  },

  // 時間切れ（非同期対局の持ち時間など）のときに代わりに指す手: 入札ならいちばん小さい札、選択なら左の賞品
  getTimeoutAction: (state, playerId) => {
    const seat = seatOf(state, playerId);
    if (!seat) return null;
    if (state.flow.phase === "bid") {
      const lowest = Math.min(...state.hands[seat]);
      return Number.isFinite(lowest) ? { type: "BID", card: lowest } : null;
    }
    return { type: "PICK", index: 0 };
  },

  // 札の数字そのものが秘密なので、相手・観戦者には入札のアクションを配らない（伏せた札は状態の "?" で見える）
  maskAction: (_state, action) => (action.type === "BID" ? null : action),

  checkWinCondition: (state) => {
    if (state.resigned) {
      const winnerId = state.players?.[other(state.resigned)] ?? undefined;
      return { isFinished: true, winnerIds: winnerId ? [winnerId] : [], message: "Resigned" };
    }
    // 手札が尽き、最後の賞品も片付いたら終局
    const done = SEATS.every((s) => state.hands[s].length === 0) && state.offer.length === 0;
    if (!done) return { isFinished: false };
    const [a, b] = [scoreOf(state, "1"), scoreOf(state, "2")];
    if (a === b) return { isFinished: true, winnerIds: [], message: `Draw (${a} - ${b})` };
    const winner: Seat = a > b ? "1" : "2";
    const winnerId = state.players?.[winner] ?? undefined;
    return {
      isFinished: true,
      winnerIds: winnerId ? [winnerId] : [],
      message: `${winnerId ?? `Player ${winner}`} wins (${a} - ${b})`,
    };
  },
});
