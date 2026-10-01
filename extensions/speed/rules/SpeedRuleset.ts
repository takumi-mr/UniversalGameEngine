import { z } from "zod";
import {
  requireRng,
  createSecret,
  type Secret,
  type BaseGameState,
  type BaseGameAction,
  type GameRuleset,
  type IGameRNG,
} from "@engine/sdk";

export type Card = string; // e.g., 'AS', '2H', 'TD', 'KC'

export interface SpeedState extends BaseGameState {
  playerIds: string[];
  hands: Record<string, Secret<Card[]>>;
  personalDecks: Record<string, Secret<Card[]>>;
  centerPiles: [Card, Card];
  sidePiles: Secret<[Card[], Card[]]>;
  isStuck: Record<string, boolean>;
}

export interface SpeedAction extends BaseGameAction {
  type: "PLAY" | "FLIP" | "START";
  card?: Card;
  pileIndex?: number; // 0 or 1
}

// Helper: Card strength (Rank only for Speed)
function getRankValue(card: Card): number {
  const rank = card.charAt(0);
  if (rank === "A") return 1;
  if (rank === "T") return 10;
  if (rank === "J") return 11;
  if (rank === "Q") return 12;
  if (rank === "K") return 13;
  const val = parseInt(rank, 10);
  return isNaN(val) ? 0 : val;
}

function isSequential(val1: number, val2: number): boolean {
  const diff = Math.abs(val1 - val2);
  // Standard Speed: A-2, 2-3, ..., Q-K, K-A
  return diff === 1 || diff === 12;
}

function createDeck(rng?: IGameRNG): Card[] {
  const suits = ["S", "H", "D", "C"];
  const ranks = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K"];
  const deck: Card[] = [];
  for (const s of suits) {
    for (const r of ranks) {
      deck.push(`${r}${s}`);
    }
  }
  // Fisher-Yates shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = requireRng(rng).nextInt(0, i);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export interface SpeedOptions {
  // エンジンのシード（serverSeed / clientSeed）などもこのオブジェクトで渡される
  [key: string]: unknown;
  playerIds?: string[];
}

export const SpeedRuleset: GameRuleset<SpeedState, SpeedAction, SpeedOptions> = {
  getInitialState: (options?: SpeedOptions, _rng?: IGameRNG): SpeedState => {
    const playerIds = options?.playerIds || [];
    return {
      status: "WAITING",
      playerIds,
      players:
        playerIds.length > 0
          ? Object.fromEntries(playerIds.map((id) => [id, id]))
          : { 0: null, 1: null },
      hands: {},
      personalDecks: {},
      centerPiles: ["", ""],
      sidePiles: createSecret([[], []] as [Card[], Card[]], [], [["?"], ["?"]]),
      isStuck: {},
    };
  },

  actionSchema: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("PLAY"),
      card: z.string().min(1).max(8),
      pileIndex: z.union([z.literal(0), z.literal(1)]),
    }),
    z.object({ type: z.literal("FLIP") }),
    z.object({ type: z.literal("START") }),
  ]),

  isValidAction: (state, action) => {
    const pId = action.playerId!;
    if (action.type === "START") {
      return (
        state.status === "WAITING" &&
        Object.values(state.players || {}).filter(Boolean).length === 2
      );
    }

    if (state.status !== "PLAYING") return false;

    if (action.type === "PLAY") {
      const { card, pileIndex } = action;
      if (!card || pileIndex === undefined || pileIndex < 0 || pileIndex > 1) return false;

      // Does player have the card?
      if (!state.hands[pId].value.includes(card)) return false;

      // Is it sequential to the top card of the pile?
      const topCard = state.centerPiles[pileIndex];
      return isSequential(getRankValue(card), getRankValue(topCard));
    }

    if (action.type === "FLIP") {
      // Can only flip if both players agree they are stuck
      return true;
    }

    return false;
  },

  reduce: (state, action, rng?: IGameRNG) => {
    const newState = structuredClone(state);
    const pId = action.playerId!;

    if (action.type === "START") {
      const players = Object.values(newState.players || {}).filter(Boolean) as string[];
      newState.playerIds = players;
      const deck = createDeck(rng);

      // Setup Speed
      // Each player: 5 in hand, 15 in personal deck
      // Center: 2 cards
      // Side piles: 5 cards each
      // Total: 20*2 + 2 + 5*2 = 40 + 2 + 10 = 52 cards. Correct.

      newState.hands = {};
      newState.personalDecks = {};
      players.forEach((id) => {
        const pDeck = deck.splice(0, 15);
        newState.personalDecks[id] = createSecret(
          pDeck,
          [id],
          pDeck.map(() => "?"),
        );
        const hDeck = deck.splice(0, 5);
        newState.hands[id] = createSecret(
          hDeck,
          [id],
          hDeck.map(() => "?"),
        );
        newState.isStuck[id] = false;
      });

      newState.centerPiles = [deck.pop()!, deck.pop()!];
      const sPiles = [deck.splice(0, 5), deck.splice(0, 5)] as [Card[], Card[]];
      newState.sidePiles = createSecret(
        sPiles,
        [],
        sPiles.map((p) => p.map(() => "?")) as [Card[], Card[]],
      );
      newState.status = "PLAYING";
      return newState;
    }

    if (action.type === "PLAY") {
      const { card, pileIndex } = action;
      if (!card || pileIndex === undefined) return state;

      // Remove from hand
      const newHand = newState.hands[pId].value.filter((c) => c !== card);
      newState.hands[pId] = createSecret(
        newHand,
        [pId],
        newHand.map(() => "?"),
      );

      // Update center pile
      newState.centerPiles[pileIndex] = card;

      // Replenish hand from personal deck
      if (newState.personalDecks[pId].value.length > 0) {
        const pDeck = [...newState.personalDecks[pId].value];
        const nextCard = pDeck.pop()!;
        newState.personalDecks[pId] = createSecret(
          pDeck,
          [pId],
          pDeck.map(() => "?"),
        );

        const newHandPostDraw = [...newState.hands[pId].value, nextCard];
        newState.hands[pId] = createSecret(
          newHandPostDraw,
          [pId],
          newHandPostDraw.map(() => "?"),
        );
      }

      // Once someone plays, nobody is stuck anymore
      Object.keys(newState.isStuck).forEach((id) => (newState.isStuck[id] = false));
    }

    if (action.type === "FLIP") {
      newState.isStuck[pId] = true;
      const allStuck = newState.playerIds.every((id) => newState.isStuck[id]);

      if (allStuck) {
        // If both stuck, flip from side piles
        const sPiles0 = newState.sidePiles.value[0];
        const sPiles1 = newState.sidePiles.value[1];
        if (sPiles0.length > 0 || sPiles1.length > 0) {
          const newSPiles = [[...sPiles0], [...sPiles1]] as [Card[], Card[]];
          if (newSPiles[0].length > 0) newState.centerPiles[0] = newSPiles[0].pop()!;
          if (newSPiles[1].length > 0) newState.centerPiles[1] = newSPiles[1].pop()!;
          newState.sidePiles = createSecret(
            newSPiles,
            [],
            newSPiles.map((p) => p.map(() => "?")) as [Card[], Card[]],
          );
        } else {
          // Side piles empty? Reshuffle center piles back into side piles?
          // In real speed, you might reshuffle or end in a draw.
          // Let's just say if everything is empty and stuck, it's a draw?
          // Actually, let's just end it.
        }
        // Reset stuck status after flip
        Object.keys(newState.isStuck).forEach((id) => (newState.isStuck[id] = false));
      }
    }

    newState.activePlayers = newState.status === "PLAYING" ? newState.playerIds : [];
    return newState;
  },

  checkWinCondition: (state) => {
    for (const pId of state.playerIds) {
      if (state.hands[pId].value.length === 0 && state.personalDecks[pId].value.length === 0) {
        return { isFinished: true, winnerIds: [pId], message: `${pId} wins!` };
      }
    }

    // Stuck condition: no side piles left and both stuck
    const allStuck =
      state.playerIds.length === 2 && state.playerIds.every((id) => state.isStuck[id]);
    const sidePilesEmpty = state.sidePiles.value.every((p) => p.length === 0);
    if (allStuck && sidePilesEmpty) {
      return {
        isFinished: true,
        winnerIds: [],
        message: "It's a draw! (No more cards to flip)",
      };
    }

    return { isFinished: false };
  },

  // 拒否の理由: 持っていないカード・数字がつながらないカード
  explainInvalidAction: (state, action) => {
    if (state.status !== "PLAYING" || action.type !== "PLAY") return undefined;
    const { card, pileIndex } = action;
    if (!card || pileIndex === undefined || pileIndex < 0 || pileIndex > 1) return undefined;
    if (!state.hands[action.playerId!]?.value.includes(card)) return { code: "NOT_IN_HAND" };
    return isSequential(getRankValue(card), getRankValue(state.centerPiles[pileIndex]!))
      ? undefined
      : { code: "NOT_ADJACENT" };
  },

  getLegalActions: (state, playerId) => {
    if (state.status !== "PLAYING") return [];
    const actions: SpeedAction[] = [];

    const hand = state.hands[playerId]?.value;
    if (!hand) return [];

    for (const card of hand) {
      for (let i = 0; i < 2; i++) {
        const topCard = state.centerPiles[i];
        if (isSequential(getRankValue(card), getRankValue(topCard))) {
          actions.push({ type: "PLAY", card, pileIndex: i, playerId });
        }
      }
    }

    actions.push({ type: "FLIP", playerId });
    return actions;
  },
};
