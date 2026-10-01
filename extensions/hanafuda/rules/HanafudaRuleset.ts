// extensions/hanafuda/rules/HanafudaRuleset.ts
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
import {
  evaluateYaku,
  finalScore,
  yakuTotal,
  type YakuId,
} from "@engine/ext-hanafuda/rules/HanafudaYaku";

// --- 1. 型定義 ---

export type Card = string; // 例: "1a", "12d1"

export interface HanafudaState extends BaseGameState {
  playerIds: string[]; // [親のID, 子のID]
  turnIndex: number; // 0 or 1

  deck: Secret<Card[]>;
  field: Card[];
  hands: Record<string, Secret<Card[]>>;
  captured: Record<string, Card[]>;

  phase: "PLAY_HAND" | "CHOOSE_HAND_MATCH" | "DRAW_DECK" | "CHOOSE_DECK_MATCH" | "KOIKOI_OR_STOP";

  pendingCard?: Card;
  matchingOptions?: Card[];

  /** 取った札でできている役の合計（倍づけの前） */
  yakuScores: Record<string, number>;
  /** 取った札でできている役 */
  yaku: Record<string, YakuId[]>;
  koikoiCount: Record<string, number>;
  /** 勝負してあがったときの結果（倍づけ後の点） */
  result?: { winnerId: string; score: number };
}

export type HanafudaActionType =
  | "START"
  | "PLAY_CARD"
  | "CHOOSE_MATCH"
  | "DRAW_DECK"
  | "CALL_KOIKOI"
  | "STOP";

export interface HanafudaAction extends BaseGameAction {
  type: HanafudaActionType;
  card?: Card;
}

// --- 2. 内部ヘルパー ---

export const getMonth = (card: Card): number => parseInt(card.match(/^\d+/)![0], 10);

const createDeck = (rng?: IGameRNG): Card[] => {
  const deck: Card[] = [];
  const distributions: Record<number, string[]> = {
    1: ["a", "c", "d", "d"],
    2: ["b", "c", "d", "d"],
    3: ["a", "c", "d", "d"],
    4: ["b", "c", "d", "d"],
    5: ["b", "c", "d", "d"],
    6: ["b", "c", "d", "d"],
    7: ["b", "c", "d", "d"],
    8: ["a", "b", "d", "d"],
    9: ["b", "c", "d", "d"],
    10: ["b", "c", "d", "d"],
    11: ["a", "b", "c", "d"],
    12: ["a", "d", "d", "d"],
  };
  for (const [month, types] of Object.entries(distributions)) {
    let dCount = 1;
    types.forEach((type) => {
      if (type === "d") {
        deck.push(`${month}d${dCount++}`);
      } else {
        deck.push(`${month}${type}`);
      }
    });
  }

  for (let i = deck.length - 1; i > 0; i--) {
    const j = requireRng(rng).nextInt(0, i);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
};

// ターン交代 or 役チェックの進行処理
const proceedToNextTurnOrYakuCheck = (state: HanafudaState, playerId: string): HanafudaState => {
  const yaku = evaluateYaku(state.captured[playerId]);
  const score = yakuTotal(yaku);

  // 役ができた・点が増えた場合はこいこい判定へ
  if (score > state.yakuScores[playerId]) {
    state.yakuScores[playerId] = score;
    state.yaku[playerId] = yaku.map((y) => y.id);
    state.phase = "KOIKOI_OR_STOP";
    return state;
  }

  // 両者の手札が尽きたら流局
  if (
    state.hands[state.playerIds[0]].value.length === 0 &&
    state.hands[state.playerIds[1]].value.length === 0
  ) {
    state.status = "FINISHED";
    state.message = "手札が尽きました。流局です。";
    state.activePlayers = [];
    return state;
  }

  // ターンを交代
  state.turnIndex = 1 - state.turnIndex;
  state.phase = "PLAY_HAND";
  state.pendingCard = undefined;
  state.matchingOptions = undefined;

  // BaseGameStateの規約に沿ってアクティブプレイヤーを更新
  state.activePlayers = [state.playerIds[state.turnIndex]];
  return state;
};

const seatedPlayerIds = (state: HanafudaState): string[] =>
  Object.values(state.players ?? {}).filter((p): p is string => typeof p === "string");

// 着席した 2 人に配札して対局を開始する（スロット "1" が親）
const startGame = (state: HanafudaState, rng?: IGameRNG): HanafudaState => {
  const playerIds = seatedPlayerIds(state);
  const deckArr = createDeck(rng);
  const handsRaw: Record<string, Card[]> = { [playerIds[0]]: [], [playerIds[1]]: [] };
  const field: Card[] = [];

  for (let i = 0; i < 8; i++) {
    handsRaw[playerIds[0]].push(deckArr.pop()!);
    handsRaw[playerIds[1]].push(deckArr.pop()!);
    field.push(deckArr.pop()!);
  }

  const hands: Record<string, Secret<Card[]>> = {};
  for (const pid of playerIds) {
    hands[pid] = createSecret(
      handsRaw[pid],
      [pid],
      handsRaw[pid].map(() => "?"),
    );
  }

  return {
    ...state,
    status: "PLAYING",
    activePlayers: [playerIds[0]], // 最初は親の番
    playerIds,
    turnIndex: 0,
    deck: createSecret(
      deckArr,
      [],
      deckArr.map(() => "?"),
    ),
    field,
    hands,
    captured: { [playerIds[0]]: [], [playerIds[1]]: [] },
    phase: "PLAY_HAND",
    pendingCard: undefined,
    matchingOptions: undefined,
    yakuScores: { [playerIds[0]]: 0, [playerIds[1]]: 0 },
    yaku: { [playerIds[0]]: [], [playerIds[1]]: [] },
    koikoiCount: { [playerIds[0]]: 0, [playerIds[1]]: 0 },
  };
};

export interface HanafudaOptions {
  // エンジンのシード（serverSeed / clientSeed）などもこのオブジェクトで渡される
  [key: string]: unknown;
  /** テスト・RL 用。指定すると最初から着席済みにする（配札は START 時） */
  playerIds?: string[];
}

// --- 3. ルールセット本体 ---

export const HanafudaRuleset: GameRuleset<HanafudaState, HanafudaAction, HanafudaOptions> = {
  getInitialState: (options?: HanafudaOptions): HanafudaState => {
    // 席は空で始め、エンジンの組み込み JOIN で埋める。配札は START で行う
    const [p1 = null, p2 = null] = options?.playerIds ?? [];
    return {
      status: "WAITING",
      players: { "1": p1, "2": p2 },
      activePlayers: [],
      playerIds: [],
      turnIndex: 0,
      deck: createSecret([], [], []),
      field: [],
      hands: {},
      captured: {},
      phase: "PLAY_HAND",
      yakuScores: {},
      yaku: {},
      koikoiCount: {},
    };
  },

  actionSchema: z.discriminatedUnion("type", [
    z.object({ type: z.literal("PLAY_CARD"), card: z.string().min(1).max(8) }),
    z.object({ type: z.literal("CHOOSE_MATCH"), card: z.string().min(1).max(8) }),
    z.object({ type: z.literal("DRAW_DECK") }),
    z.object({ type: z.literal("CALL_KOIKOI") }),
    z.object({ type: z.literal("STOP") }),
    z.object({ type: z.literal("START") }),
  ]),

  isValidAction: (state, action) => {
    if (action.type === "START") {
      return state.status === "WAITING" && seatedPlayerIds(state).length === 2;
    }
    if (state.status !== "PLAYING") return false;

    // エンジン側で検証済みの playerId を使用
    const pId = action.playerId;
    if (!pId || !state.activePlayers?.includes(pId)) return false;

    // getLegalActions で生成されるリストに存在するかどうかで判定（ロジックの共通化）
    const legalActions = HanafudaRuleset.getLegalActions(state, pId);

    return legalActions.some((legalAction) => {
      if (legalAction.type !== action.type) return false;
      if (action.card && legalAction.card !== action.card) return false;
      return true;
    });
  },

  getLegalActions: (state, playerId) => {
    if (state.status !== "PLAYING") return [];
    if (!state.activePlayers?.includes(playerId)) return [];

    const actions: HanafudaAction[] = [];

    switch (state.phase) {
      case "PLAY_HAND":
        state.hands[playerId].value.forEach((card) => {
          actions.push({ type: "PLAY_CARD", card, playerId });
        });
        break;
      case "CHOOSE_HAND_MATCH":
      case "CHOOSE_DECK_MATCH":
        state.matchingOptions?.forEach((card) => {
          actions.push({ type: "CHOOSE_MATCH", card, playerId });
        });
        break;
      case "DRAW_DECK":
        actions.push({ type: "DRAW_DECK", playerId });
        break;
      case "KOIKOI_OR_STOP":
        actions.push({ type: "CALL_KOIKOI", playerId });
        actions.push({ type: "STOP", playerId });
        break;
    }

    return actions;
  },

  reduce: (state, action, rng?: IGameRNG) => {
    if (action.type === "START") return startGame(state, rng);

    const newState = structuredClone(state);
    const pId = action.playerId!;

    // 変更点: newState.phase を直接書き換えるのではなく、次のフェーズを return するように変更
    const handleCardMatch = (
      playedCard: Card,
      nextPhaseZeroOrOne: HanafudaState["phase"],
      nextPhaseTwo: HanafudaState["phase"],
    ): HanafudaState["phase"] => {
      const month = getMonth(playedCard);
      const matches = newState.field.filter((c) => getMonth(c) === month);

      if (matches.length === 0) {
        newState.field.push(playedCard);
        return nextPhaseZeroOrOne;
      } else if (matches.length === 1 || matches.length === 3) {
        newState.captured[pId].push(playedCard, ...matches);
        newState.field = newState.field.filter((c) => !matches.includes(c));
        return nextPhaseZeroOrOne;
      } else if (matches.length === 2) {
        newState.pendingCard = playedCard;
        newState.matchingOptions = matches;
        return nextPhaseTwo;
      }
      return newState.phase; // fallback
    };

    switch (newState.phase) {
      case "PLAY_HAND": {
        const newHand = newState.hands[pId].value.filter((c) => c !== action.card);
        newState.hands[pId] = createSecret(
          newHand,
          [pId],
          newHand.map(() => "?"),
        );
        // 変更点: 戻り値を受け取って明示的に代入する
        newState.phase = handleCardMatch(action.card!, "DRAW_DECK", "CHOOSE_HAND_MATCH");
        break;
      }

      case "CHOOSE_HAND_MATCH": {
        newState.captured[pId].push(newState.pendingCard!, action.card!);
        newState.field = newState.field.filter((c) => c !== action.card);
        newState.pendingCard = undefined;
        newState.matchingOptions = undefined;
        newState.phase = "DRAW_DECK";
        break;
      }

      case "DRAW_DECK": {
        if (newState.deck.value.length === 0) {
          return proceedToNextTurnOrYakuCheck(newState, pId);
        }
        const dDeck = [...newState.deck.value];
        const drawnCard = dDeck.pop()!;
        newState.deck = createSecret(
          dDeck,
          [],
          dDeck.map(() => "?"),
        );
        // 変更点: 戻り値を受け取って明示的に代入する
        newState.phase = handleCardMatch(drawnCard, "PLAY_HAND", "CHOOSE_DECK_MATCH");

        // ここで比較しても、直前で代入されているので TypeScript はエラーを出さない！
        if (newState.phase === "PLAY_HAND") {
          return proceedToNextTurnOrYakuCheck(newState, pId);
        }
        break;
      }

      case "CHOOSE_DECK_MATCH": {
        newState.captured[pId].push(newState.pendingCard!, action.card!);
        newState.field = newState.field.filter((c) => c !== action.card);
        newState.pendingCard = undefined;
        newState.matchingOptions = undefined;
        return proceedToNextTurnOrYakuCheck(newState, pId);
      }

      case "KOIKOI_OR_STOP": {
        if (action.type === "STOP") {
          newState.status = "FINISHED";
          // 7 文以上で 2 倍、相手がこいこいしていたら 2 倍
          const opponent = newState.playerIds.find((id) => id !== pId)!;
          const score = finalScore(newState.yakuScores[pId], newState.koikoiCount[opponent] > 0);
          newState.result = { winnerId: pId, score };
          newState.message = `プレイヤー ${pId} の勝ち（${score}文）`;
          newState.activePlayers = [];
        } else if (action.type === "CALL_KOIKOI") {
          newState.koikoiCount[pId]++;
          newState.turnIndex = 1 - newState.turnIndex;
          newState.phase = "PLAY_HAND";
          newState.activePlayers = [newState.playerIds[newState.turnIndex]];
        }
        break;
      }
    }

    return newState;
  },

  checkWinCondition: (state) => {
    if (state.status === "FINISHED") {
      const winnerIds = state.result ? [state.result.winnerId] : [];
      return { isFinished: true, winnerIds, message: state.message };
    }
    return { isFinished: false };
  },
};
