// extensions/high-low/rules/HighLowRuleset.ts
import { z } from "zod";
import {
  requireRng,
  type GameRuleset,
  type BaseGameState,
  createSecret,
  type Secret,
  type IGameRNG,
} from "@engine/sdk";

// --- 1. ドメイン（トランプ特有）の型定義 ---
export type Suit = "♠" | "♥" | "♦" | "♣";
export type PlayerId = 1 | 2;

export interface Card {
  suit: Suit;
  rank: number; // 1(A) ~ 13(K)
}

// --- 2. 状態とアクションの型定義 ---
export interface HighLowState extends BaseGameState {
  deck: Secret<Card[]>; // 山札（誰にも見えない。他人には枚数分の "?"）
  currentTurn: PlayerId; // 現在のターン
  baseCard: Card | null; // 基準となるカード
  lastGuess: "HIGH" | "LOW" | null; // 直前の予想
  lastResultCard: Card | null; // 直前に引いたカード
  scores: Record<PlayerId, number>; // スコア
  round: number; // 現在のラウンド数
}

export type HighLowAction =
  | { type: "GUESS"; choice: "HIGH" | "LOW"; playerId?: string }
  | { type: "START"; playerId?: string };

// --- 3. ヘルパー関数: シャッフルされた山札を作る ---
function createDeck(rng?: IGameRNG): Card[] {
  const suits: Suit[] = ["♠", "♥", "♦", "♣"];
  const deck: Card[] = [];
  for (const suit of suits) {
    for (let rank = 1; rank <= 13; rank++) {
      deck.push({ suit, rank });
    }
  }
  // フィッシャー–イェーツのシャッフル
  for (let i = deck.length - 1; i > 0; i--) {
    const j = requireRng(rng).nextInt(0, i);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** 山札を Secret に包む（誰にも見えない。枚数だけ公開） */
export function secretDeck(cards: Card[]): Secret<Card[]> {
  return createSecret(
    cards,
    [],
    cards.map(() => "?"),
  );
}

const getRankLabel = (rank: number) => {
  if (rank === 1) return "A";
  if (rank === 11) return "J";
  if (rank === 12) return "Q";
  if (rank === 13) return "K";
  return rank.toString();
};

/** 1 人で遊んでいるか（着席しているのが 1 人だけ） */
const isSolo = (state: HighLowState): boolean =>
  Object.values(state.players ?? {}).filter(Boolean).length === 1;

// --- 4. ルールセット本体 ---
export const HighLowActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("GUESS"), choice: z.enum(["HIGH", "LOW"]) }),
  z.object({ type: z.literal("START") }),
]);

export const HighLowRuleset: GameRuleset<HighLowState, HighLowAction> = {
  getInitialState: (_options?: unknown, _rng?: IGameRNG) => {
    return {
      status: "WAITING",
      message: "Waiting for players...",
      deck: secretDeck([]),
      currentTurn: 1,
      baseCard: null,
      lastGuess: null,
      lastResultCard: null,
      scores: { 1: 0, 2: 0 },
      round: 1,
      players: { 1: null, 2: null },
    };
  },

  actionSchema: HighLowActionSchema,

  isValidAction: (state, action) => {
    if (action.type === "START") {
      return (
        state.status === "WAITING" && Object.values(state.players || {}).filter(Boolean).length >= 1
      );
    }

    if (state.status !== "PLAYING") return false;
    if (action.type !== "GUESS") return false;

    // ターンプレイヤーチェック
    const turn = state.currentTurn;
    if (state.players && state.players[turn] && state.players[turn] !== action.playerId) {
      return false;
    }

    if (state.deck.value.length === 0) return false;
    return true;
  },

  reduce: (state, action, rng?: IGameRNG) => {
    if (action.type === "START") {
      const deck = createDeck(rng);
      const baseCard = deck.pop()!;
      return {
        ...state,
        status: "PLAYING",
        deck: secretDeck(deck),
        baseCard,
        message: `Game Started! Base card is ${baseCard.suit}${getRankLabel(baseCard.rank)}. Player 1's turn!`,
        activePlayers: state.players
          ? state.players[1] || state.players["1"]
            ? [state.players[1] || state.players["1"]]
            : []
          : [],
      };
    }

    if (action.type !== "GUESS") return state;

    const deck = [...state.deck.value];
    const resultCard = deck.pop()!;
    const newState: HighLowState = {
      ...state,
      deck: secretDeck(deck),
      scores: { ...state.scores },
    };
    const baseCard = state.baseCard!;

    newState.lastGuess = action.choice;
    newState.lastResultCard = resultCard;

    let isCorrect = false;
    if (action.choice === "HIGH") {
      isCorrect = resultCard.rank > baseCard.rank;
    } else {
      isCorrect = resultCard.rank < baseCard.rank;
    }

    if (isCorrect) {
      newState.scores[state.currentTurn]++;
      newState.message = `Correct! ${resultCard.suit}${getRankLabel(resultCard.rank)} was ${action.choice}er than ${baseCard.suit}${getRankLabel(baseCard.rank)}.`;
    } else if (resultCard.rank === baseCard.rank) {
      newState.message = `Draw! Both were ${getRankLabel(resultCard.rank)}.`;
    } else {
      newState.message = `Wrong! ${resultCard.suit}${getRankLabel(resultCard.rank)} was not ${action.choice}er than ${baseCard.suit}${getRankLabel(baseCard.rank)}.`;
    }

    // 次の準備
    newState.baseCard = resultCard;
    newState.round++;
    // 1 人で遊んでいる（相手の席が空）ときは手番を回さない（空席に回すと誰も指せなくなる）
    const otherTurn = (state.currentTurn === 1 ? 2 : 1) as PlayerId;
    const nextTurn = isSolo(state) ? state.currentTurn : otherTurn;
    newState.currentTurn = nextTurn;

    // 手番プレイヤーのIDを設定（AIの自動実行に必要）
    const nextPlayerId = newState.players ? newState.players[nextTurn] : null;
    newState.activePlayers = nextPlayerId ? [nextPlayerId] : [];

    return newState;
  },

  checkWinCondition: (state) => {
    // 先に5ポイント取ったら勝ち
    if (state.scores[1] >= 5) {
      return {
        isFinished: true,
        winnerIds: state.players?.[1] ? [state.players[1]!] : [],
        message: "Player 1 Wins!",
      };
    }
    if (state.scores[2] >= 5) {
      return {
        isFinished: true,
        winnerIds: state.players?.[2] ? [state.players[2]!] : [],
        message: "Player 2 Wins!",
      };
    }
    // 山札切れ
    if (state.deck.value.length === 0) {
      // 1 人のときは 5 点に届かなかったので勝者なし
      if (isSolo(state)) {
        return { isFinished: true, winnerIds: [], message: "Deck out! Game finished." };
      }
      const p1 = state.scores[1];
      const p2 = state.scores[2];
      const winners = [];
      if (p1 >= p2 && state.players?.[1]) winners.push(state.players[1]!);
      if (p2 >= p1 && state.players?.[2]) winners.push(state.players[2]!);
      return {
        isFinished: true,
        winnerIds: winners,
        message: "Deck out! Game finished.",
      };
    }
    return { isFinished: false };
  },

  applyWinResult: (state, winResult) => ({
    ...state,
    status: "FINISHED",
    message: winResult.message,
    activePlayers: [],
  }),

  getLegalActions: (state, playerId) => {
    if (state.status === "WAITING") {
      const action: HighLowAction = { type: "START", playerId };
      if (HighLowRuleset.isValidAction(state, action)) return [action];
      return [];
    }

    if (state.status !== "PLAYING") return [];

    const turn = state.currentTurn;
    const currentPlayerId = state.players ? state.players[turn] : null;
    if (currentPlayerId && currentPlayerId !== playerId) {
      return [];
    }

    return [
      { type: "GUESS", choice: "HIGH", playerId },
      { type: "GUESS", choice: "LOW", playerId },
    ];
  },
};
