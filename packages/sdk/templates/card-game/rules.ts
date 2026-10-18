// ルール（GameRuleset）。フロントとバックエンドの両方で動くので、@engine/sdk 以外のエンジン実装・UI に依存しない。
//
// 雛形のゲーム: 手札出し（2〜4 人）。山札から手札を配り、場の札と「色」か「数字」が同じ札を 1 枚ずつ出す。
// 出せる札が無ければ山札から 1 枚引く（山札が尽きたら、場の札の下を切り直して山札にする）。引けもしなければパス。
// 最初に手札を無くした人の勝ち。全員が続けてパスしたら、手札の少ない人の勝ち。
//
// 隠し情報のあるゲームの書き方の例:
//   - 手札は持ち主にだけ見える Secret、山札は誰にも見えない Secret。枚数は別の項目で公開する
//     （Secret で包んでいない項目は観戦者を含む全員に平文で届く）
//   - 乱数（シャッフル）はエンジンが渡す rng だけを使う（requireRng と SDK の shuffled）
//   - 手番・フェーズはヘルパー defineFlowRuleset に任せ、手ごとの isValid / apply / enumerate だけを書く
//   - AI が相手の手札を覗かずに読めるように、見えない札を埋め直す決定化（determinizer.ts）を付ける
import { z } from "zod";
import {
  createSecret,
  defineFlowRuleset,
  isSecret,
  requireRng,
  shuffled,
  type FlowState,
  type IGameRNG,
  type Secret,
} from "@engine/sdk";

export const COLORS = ["red", "green", "blue", "yellow"] as const;
export type ShedColor = (typeof COLORS)[number];
/** 数字は 1〜MAX_RANK */
export const MAX_RANK = 8;

export interface ShedCard {
  color: ShedColor;
  rank: number;
}

/** 配る枚数の既定と、部屋作成時に選べる範囲（index.ts の createOptions） */
export const DEFAULT_HAND_SIZE = 5;
export const MIN_HAND_SIZE = 3;
export const MAX_HAND_SIZE = 7;

export interface ShedOptions {
  handSize?: number;
}

/** 直前の手（全員に見える。引いた札そのものは見せない） */
export type ShedLastMove =
  | { type: "PLAY"; playerId: string; card: ShedCard }
  | { type: "DRAW"; playerId: string }
  | { type: "PASS"; playerId: string };

export interface ShedState extends FlowState {
  handSize: number;
  /** 手札（playerId ごと）。持ち主にだけ見える。相手・観戦者には "?" */
  hands: Record<string, Secret<ShedCard[]>>;
  /** 手札の枚数（全員に見える） */
  handCounts: Record<string, number>;
  /** 山札。並び順を知ると有利なので誰にも見せない */
  deck: Secret<ShedCard[]>;
  /** 山札の残り枚数（全員に見える） */
  deckCount: number;
  /** 場の札（最後が一番上。全員に見える） */
  pile: ShedCard[];
  /** 続けてパスした人数。全員がパスしたら終局 */
  passes: number;
  lastMove?: ShedLastMove;
  /** 投了した人（その人の負け） */
  resigned?: string;
}

export type ShedAction =
  | { type: "PLAY"; color: ShedColor; rank: number; playerId?: string; timestamp?: number }
  | { type: "DRAW"; playerId?: string; timestamp?: number }
  | { type: "PASS"; playerId?: string; timestamp?: number }
  | { type: "RESIGN"; playerId?: string; timestamp?: number };

// クライアントから届くアクションの形。playerId / timestamp はサーバーが付けるので含めない
const ShedActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("PLAY"),
    color: z.enum(COLORS),
    rank: z.number().int().min(1).max(MAX_RANK),
  }),
  z.object({ type: z.literal("DRAW") }),
  z.object({ type: z.literal("PASS") }),
  z.object({ type: z.literal("RESIGN") }),
]);

/** 全部の札（色 × 数字） */
export const fullDeck = (): ShedCard[] =>
  COLORS.flatMap((color) =>
    Array.from({ length: MAX_RANK }, (_, i): ShedCard => ({ color, rank: i + 1 })),
  );

export const sameCard = (a: ShedCard, b: ShedCard) => a.color === b.color && a.rank === b.rank;

/** 場の一番上 */
export const topCard = (state: ShedState): ShedCard | undefined =>
  state.pile[state.pile.length - 1];

/** 場に出せるか（場の札と色か数字が同じ） */
export const canPlayOn = (card: ShedCard, top: ShedCard | undefined) =>
  !top || card.color === top.color || card.rank === top.rank;

/**
 * playerId の手札。サーバーではマスク前の Secret、画面（useGameSession の合法手）ではマスク済みの状態
 * （自分の手札は中身の配列、相手の手札は "?"）が来るので、どちらでも読めるようにする
 */
export const handOf = (state: ShedState, playerId: string): ShedCard[] => {
  const hand: unknown = state.hands[playerId];
  const cards = isSecret(hand) ? hand.value : hand;
  return Array.isArray(cards) ? (cards as ShedCard[]) : [];
};

const playableCards = (state: ShedState, playerId: string) =>
  handOf(state, playerId).filter((card) => canPlayOn(card, topCard(state)));

/** 山札と、切り直せる場の札（一番上を除く）を合わせた、引ける札の数 */
const drawableCount = (state: ShedState) => state.deckCount + Math.max(0, state.pile.length - 1);

/** 手札を持ち主にだけ見える Secret にする */
export const secretHand = (cards: ShedCard[], playerId: string) => createSecret(cards, [playerId]);

/** 山札を誰にも見えない Secret にする */
export const secretDeck = (cards: ShedCard[]) => createSecret(cards, []);

/** 山札から 1 枚引く。山札が尽きていたら、場の一番上以外を切り直して山札にする */
const drawOne = (state: ShedState, playerId: string, rng: IGameRNG | undefined): ShedState => {
  let deck = state.deck.value;
  let pile = state.pile;
  if (deck.length === 0) {
    deck = shuffled(requireRng(rng), pile.slice(0, -1));
    pile = pile.slice(-1);
  }
  const [card, ...rest] = deck;
  if (!card) return state;
  const hand = [...handOf(state, playerId), card];
  return {
    ...state,
    deck: secretDeck(rest),
    deckCount: rest.length,
    pile,
    hands: { ...state.hands, [playerId]: secretHand(hand, playerId) },
    handCounts: { ...state.handCounts, [playerId]: hand.length },
  };
};

/** 手札の少ない人（同じ枚数なら全員）。投了した人は除く */
const fewestCards = (state: ShedState): string[] => {
  const ids = state.flow.playOrder.filter((id) => id !== state.resigned);
  const fewest = Math.min(...ids.map((id) => state.handCounts[id] ?? 0));
  return ids.filter((id) => (state.handCounts[id] ?? 0) === fewest);
};

export const ShedRuleset = defineFlowRuleset<ShedState, ShedAction, ShedOptions>({
  // 初期状態（flow はヘルパーが足す）。山札はここでシャッフルし、配るのは開始時（onStart）
  setup: (options) => {
    const handSize = options?.handSize ?? DEFAULT_HAND_SIZE;
    return {
      status: "WAITING",
      // 4 席。2 人以上座れば開始できる（minPlayers）。空席は手番の順番に入らない
      players: { "1": null, "2": null, "3": null, "4": null },
      activePlayers: [],
      handSize,
      hands: {},
      handCounts: {},
      deck: secretDeck([]),
      deckCount: 0,
      pile: [],
      passes: 0,
    };
  },
  minPlayers: 2,
  actionSchema: ShedActionSchema,

  // 開始時: 山札を切り、着席した人（flow.playOrder）に配って、1 枚を場にめくる
  onStart: (state, ctx) => {
    const deck = shuffled(requireRng(ctx.rng), fullDeck());
    const hands: ShedState["hands"] = {};
    const handCounts: ShedState["handCounts"] = {};
    for (const playerId of ctx.flow.playOrder) {
      hands[playerId] = secretHand(deck.splice(0, state.handSize), playerId);
      handCounts[playerId] = state.handSize;
    }
    const first = deck.shift()!;
    return {
      ...state,
      hands,
      handCounts,
      pile: [first],
      deck: secretDeck(deck),
      deckCount: deck.length,
    };
  },

  // 1 手番に 1 手（出す・引く・パスのどれか）
  turn: { maxMoves: 1 },

  moves: {
    PLAY: {
      isValid: (state, action, ctx) =>
        handOf(state, ctx.playerId ?? "").some(
          (card) => sameCard(card, action) && canPlayOn(card, topCard(state)),
        ),
      enumerate: (state, playerId) =>
        playableCards(state, playerId).map((card) => ({ type: "PLAY" as const, ...card })),
      apply: (state, action, ctx) => {
        const card: ShedCard = { color: action.color, rank: action.rank };
        const hand = handOf(state, ctx.playerId).filter((c) => !sameCard(c, card));
        return {
          ...state,
          pile: [...state.pile, card],
          hands: { ...state.hands, [ctx.playerId]: secretHand(hand, ctx.playerId) },
          handCounts: { ...state.handCounts, [ctx.playerId]: hand.length },
          passes: 0,
          lastMove: { type: "PLAY", playerId: ctx.playerId, card },
        };
      },
    },
    // 出せる札が無いときだけ引ける（引いた札はその手番には出せない）
    DRAW: {
      isValid: (state, _action, ctx) =>
        playableCards(state, ctx.playerId ?? "").length === 0 && drawableCount(state) > 0,
      enumerate: () => [{ type: "DRAW" as const }],
      apply: (state, _action, ctx) => ({
        ...drawOne(state, ctx.playerId, ctx.rng),
        passes: 0,
        lastMove: { type: "DRAW", playerId: ctx.playerId },
      }),
    },
    // 出せも引けもしないときのパス（手番のプレイヤーに必ず合法手があるように）
    PASS: {
      isValid: (state, _action, ctx) =>
        playableCards(state, ctx.playerId ?? "").length === 0 && drawableCount(state) === 0,
      enumerate: () => [{ type: "PASS" as const }],
      apply: (state, _action, ctx) => ({
        ...state,
        passes: state.passes + 1,
        lastMove: { type: "PASS", playerId: ctx.playerId },
      }),
    },
    // 手番でなくても投了できる。enumerate を書かないので AI の候補には入らない
    RESIGN: {
      anytime: true,
      apply: (state, _action, ctx) => ({ ...state, resigned: ctx.playerId }),
    },
  },

  // 時間切れのときに代わりに指す手: 出せる札があれば最初の 1 枚、無ければ引く・パス
  getTimeoutAction: (state, playerId) => {
    const [card] = playableCards(state, playerId);
    if (card) return { type: "PLAY", ...card };
    return drawableCount(state) > 0 ? { type: "DRAW" } : { type: "PASS" };
  },

  // 拒否した手の理由（省略可）。文言は messages の rejections.<code>
  explainInvalidAction: (state, action) => {
    if (action.type !== "PLAY") return undefined;
    const top = topCard(state);
    if (!handOf(state, action.playerId ?? "").some((card) => sameCard(card, action))) {
      return { code: "NOT_IN_HAND" };
    }
    return top && !canPlayOn(action, top) ? { code: "DOES_NOT_MATCH" } : undefined;
  },

  // 状態だけから判定する（status を見ない）。開始前は playOrder が空なので決着しない
  checkWinCondition: (state) => {
    const order = state.flow.playOrder;
    if (order.length === 0) return { isFinished: false };
    const emptied = order.find((id) => id !== state.resigned && state.handCounts[id] === 0);
    if (emptied) return { isFinished: true, winnerIds: [emptied], message: `${emptied} wins` };
    if (state.resigned || state.passes >= order.length) {
      const winnerIds = fewestCards(state);
      return { isFinished: true, winnerIds, message: `${winnerIds.join(", ")} wins` };
    }
    return { isFinished: false };
  },
});
