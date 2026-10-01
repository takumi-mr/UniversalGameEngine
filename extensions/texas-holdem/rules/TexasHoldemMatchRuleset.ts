// extensions/texas-holdem/rules/TexasHoldemMatchRuleset.ts
//
// テキサスホールデムのトーナメント。1 ハンドは TexasHoldemRuleset のまま入れ子に持ち、
// ハンドをまたいでチップを持ち越す・ボタンを回す・ブラインドを上げる・脱落を管理する。
//
// - チップが尽きた人は脱落し、最後の 1 人が勝ち
// - maxHands（0 なら無制限）に達したら、その時点でチップが最も多い人が勝ち
// - blindIncreaseEvery ハンドごとにブラインドが 2 倍になる（0 なら上げない）
// - アクションは 1 ハンドのもの（FOLD / CHECK / CALL / RAISE）をそのまま受け取り、現在のハンドへ渡す。
//   ハンドが終わると結果を lastHand に残して、すぐ次のハンドを配る
//
// 進行: 空席の WAITING で始まり、エンジンの組み込み JOIN で着席したら START で最初のハンドを配る。
import type { BaseGameState, GameRuleset, IGameRNG } from "@engine/sdk";
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  DEFAULT_INITIAL_CHIPS,
  DEFAULT_BIG_BLIND,
  TexasHoldemActionSchema,
  TexasHoldemRuleset,
  type TexasHoldemAction,
  type TexasHoldemResult,
  type TexasHoldemState,
} from "@engine/ext-texas-holdem/rules/TexasHoldemRuleset";

export const DEFAULT_BLIND_INCREASE_EVERY = 10;

export interface TexasHoldemMatchSettings {
  initialChips: number;
  /** 最初のビッグブラインド（スモールはその半分） */
  startingBigBlind: number;
  /** このハンド数ごとにブラインドを 2 倍にする（0 なら上げない） */
  blindIncreaseEvery: number;
  /** このハンド数で打ち切ってチップの多い順に順位を付ける（0 なら最後の 1 人まで） */
  maxHands: number;
}

/** 終わったハンドの公開情報（次のハンドを配った後も結果を見せるため） */
export interface TexasHoldemHandSummary {
  handNumber: number;
  result: TexasHoldemResult;
  communityCards: string[];
  /** ショーダウンで公開された手札（フォールド勝ちなら空） */
  revealedHands: Record<string, string[]>;
  /** このハンドで脱落した人 */
  eliminated: string[];
}

export interface TexasHoldemMatchState extends BaseGameState {
  settings: TexasHoldemMatchSettings;
  /** 参加者の席順（脱落者も含む） */
  playerIds: string[];
  /** ハンドの間の持ちチップ（進行中のハンドのチップは hand.playerChips） */
  chips: Record<string, number>;
  /** 脱落した順 */
  eliminated: string[];
  /** 進行中（終了後は最後）のハンドの番号（1 始まり。開始前は 0） */
  handNumber: number;
  /** ボタンの席（playerIds 上のインデックス） */
  buttonIndex: number;
  smallBlind: number;
  bigBlind: number;
  hand: TexasHoldemState;
  lastHand?: TexasHoldemHandSummary;
  /** 現在の順位（生存者はチップの多い順、脱落者は後に落ちた順） */
  ranking: string[];
  /** 終了時の勝者 */
  winnerIds?: string[];
}

export type TexasHoldemMatchAction = TexasHoldemAction;

export interface TexasHoldemMatchOptions {
  // エンジンのシード（serverSeed / clientSeed）などもこのオブジェクトで渡される
  [key: string]: unknown;
  initialChips?: number;
  bigBlind?: number;
  blindIncreaseEvery?: number;
  maxHands?: number;
}

const positiveInt = (v: unknown, fallback: number) =>
  typeof v === "number" && Number.isInteger(v) && v > 0 ? v : fallback;
const nonNegativeInt = (v: unknown, fallback: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : fallback;

function seatedPlayerIds(state: BaseGameState): string[] {
  return Object.values(state.players ?? {}).filter((id): id is string => typeof id === "string");
}

const alive = (state: Pick<TexasHoldemMatchState, "playerIds" | "eliminated">) =>
  state.playerIds.filter((id) => !state.eliminated.includes(id));

/** handNumber 番目のハンドのブラインド */
function blindsFor(settings: TexasHoldemMatchSettings, handNumber: number) {
  const level =
    settings.blindIncreaseEvery > 0
      ? Math.floor((handNumber - 1) / settings.blindIncreaseEvery)
      : 0;
  // 何百ハンド続いても桁あふれしないように抑える
  const bigBlind = Math.min(settings.startingBigBlind * 2 ** level, Number.MAX_SAFE_INTEGER);
  return { smallBlind: Math.max(1, Math.floor(bigBlind / 2)), bigBlind };
}

/** 生存者はチップの多い順（同点は席順）、脱落者は後に落ちた順 */
function rankingOf(state: Pick<TexasHoldemMatchState, "playerIds" | "eliminated" | "chips">) {
  const living = alive(state).sort(
    (a, b) =>
      state.chips[b]! - state.chips[a]! || state.playerIds.indexOf(a) - state.playerIds.indexOf(b),
  );
  return [...living, ...[...state.eliminated].reverse()];
}

/** buttonIndex の席から数えて、次に生存している席（buttonIndex 自身は含まない） */
function nextAliveSeat(state: TexasHoldemMatchState, buttonIndex: number): number {
  const n = state.playerIds.length;
  for (let k = 1; k <= n; k++) {
    const i = (buttonIndex + k) % n;
    if (!state.eliminated.includes(state.playerIds[i]!)) return i;
  }
  return buttonIndex;
}

/** 生存者で次のハンドを配る（ボタンは buttonIndex の席） */
function dealHand(
  state: TexasHoldemMatchState,
  handNumber: number,
  rng?: IGameRNG,
): TexasHoldemMatchState {
  const living = alive(state);
  const { smallBlind, bigBlind } = blindsFor(state.settings, handNumber);
  const waiting = TexasHoldemRuleset.getInitialState({
    playerIds: living,
    playerChips: state.chips,
    initialChips: state.settings.initialChips,
    smallBlind,
    bigBlind,
    dealerIndex: living.indexOf(state.playerIds[state.buttonIndex]!),
  });
  const hand = TexasHoldemRuleset.reduce(waiting, { type: "START", playerId: living[0] }, rng);
  return {
    ...state,
    handNumber,
    smallBlind,
    bigBlind,
    hand,
    activePlayers: hand.activePlayers,
    turnDeadline: hand.turnDeadline,
  };
}

/** ハンドの結果を反映し、脱落を確定して次のハンドへ進むか、トーナメントを終える */
function settleHand(
  state: TexasHoldemMatchState,
  hand: TexasHoldemState,
  rng?: IGameRNG,
): TexasHoldemMatchState {
  const chips = { ...state.chips, ...hand.playerChips };
  // 同じハンドで落ちた人は、ハンド開始時のチップが多い方を上位にする（後に落ちた扱い）
  const busted = hand.playerIds
    .filter((id) => chips[id] === 0)
    .sort(
      (a, b) =>
        state.chips[a]! - state.chips[b]! ||
        state.playerIds.indexOf(b) - state.playerIds.indexOf(a),
    );
  const revealedHands: Record<string, string[]> = {};
  for (const entry of hand.result?.showdown ?? []) {
    revealedHands[entry.playerId] = [...hand.hands[entry.playerId]!.value];
  }
  const settled: TexasHoldemMatchState = {
    ...state,
    chips,
    eliminated: [...state.eliminated, ...busted],
    hand,
    lastHand: {
      handNumber: state.handNumber,
      result: hand.result!,
      communityCards: hand.communityCards,
      revealedHands,
      eliminated: busted,
    },
  };
  const ranking = rankingOf(settled);

  const living = alive(settled);
  const reachedLimit = state.settings.maxHands > 0 && state.handNumber >= state.settings.maxHands;
  if (living.length <= 1 || reachedLimit) {
    const top = chips[ranking[0]!]!;
    const winners =
      living.length <= 1 ? ranking.slice(0, 1) : living.filter((id) => chips[id] === top);
    return {
      ...settled,
      status: "FINISHED",
      ranking,
      winnerIds: winners,
      activePlayers: [],
      turnDeadline: undefined,
      message:
        living.length <= 1
          ? `Tournament finished after ${state.handNumber} hands. Winner: ${winners[0]}.`
          : `Hand limit reached (${state.handNumber}). Chip leader: ${winners.join(", ")}.`,
    };
  }

  const next = dealHand(
    { ...settled, ranking, buttonIndex: nextAliveSeat(settled, state.buttonIndex) },
    state.handNumber + 1,
    rng,
  );
  return {
    ...next,
    message: `Hand ${state.handNumber} finished. Hand ${next.handNumber} (blinds ${next.smallBlind}/${next.bigBlind}).`,
  };
}

export const TexasHoldemMatchRuleset: GameRuleset<
  TexasHoldemMatchState,
  TexasHoldemMatchAction,
  TexasHoldemMatchOptions
> = {
  getInitialState: (options = {}) => {
    const settings: TexasHoldemMatchSettings = {
      initialChips: positiveInt(options.initialChips, DEFAULT_INITIAL_CHIPS),
      startingBigBlind: positiveInt(options.bigBlind, DEFAULT_BIG_BLIND),
      blindIncreaseEvery: nonNegativeInt(options.blindIncreaseEvery, DEFAULT_BLIND_INCREASE_EVERY),
      maxHands: nonNegativeInt(options.maxHands, 0),
    };
    const { smallBlind, bigBlind } = blindsFor(settings, 1);
    const players: Record<string, string | null> = {};
    for (let i = 0; i < MAX_PLAYERS; i++) players[String(i + 1)] = null;
    return {
      status: "WAITING",
      players,
      activePlayers: [],
      settings,
      playerIds: [],
      chips: {},
      eliminated: [],
      handNumber: 0,
      buttonIndex: 0,
      smallBlind,
      bigBlind,
      // 開始前のプレースホルダ（配る前の空のハンド）
      hand: TexasHoldemRuleset.getInitialState({
        initialChips: settings.initialChips,
        smallBlind,
        bigBlind,
      }),
      ranking: [],
    };
  },

  // アクションは 1 ハンドのものをそのまま受け取る
  actionSchema: TexasHoldemActionSchema,

  isValidAction: (state, action) => {
    if (action.type === "START") {
      return state.status === "WAITING" && seatedPlayerIds(state).length >= MIN_PLAYERS;
    }
    if (state.status !== "PLAYING") return false;
    return TexasHoldemRuleset.isValidAction(state.hand, action);
  },

  // 拒否の理由は進行中のハンドに委ねる
  explainInvalidAction: (state, action) =>
    state.status === "PLAYING"
      ? TexasHoldemRuleset.explainInvalidAction?.(state.hand, action)
      : undefined,

  reduce: (state, action, rng) => {
    if (action.type === "START") {
      const playerIds = seatedPlayerIds(state).slice(0, MAX_PLAYERS);
      // 開始後の飛び入りを防ぐため空席は閉じる
      const players: Record<string, string | null> = {};
      for (const [slot, id] of Object.entries(state.players ?? {})) {
        if (id !== null) players[slot] = id;
      }
      const started = dealHand(
        {
          ...state,
          status: "PLAYING",
          players,
          playerIds,
          chips: Object.fromEntries(playerIds.map((id) => [id, state.settings.initialChips])),
          eliminated: [],
          buttonIndex: 0,
          ranking: playerIds,
        },
        1,
        rng,
      );
      return {
        ...started,
        message: `Tournament started. Hand 1 (blinds ${started.smallBlind}/${started.bigBlind}).`,
      };
    }

    let hand = TexasHoldemRuleset.reduce(state.hand, action, rng);
    const result = TexasHoldemRuleset.checkWinCondition(hand);
    if (!result.isFinished) {
      return {
        ...state,
        hand,
        activePlayers: hand.activePlayers,
        turnDeadline: hand.turnDeadline,
      };
    }
    hand = TexasHoldemRuleset.applyWinResult!(hand, result);
    return settleHand(state, hand, rng);
  },

  checkWinCondition: (state) =>
    state.status === "FINISHED"
      ? { isFinished: true, winnerIds: state.winnerIds ?? [], message: state.message }
      : { isFinished: false },

  getTimeoutAction: (state, playerId) =>
    state.status === "PLAYING" ? TexasHoldemRuleset.getTimeoutAction!(state.hand, playerId) : null,

  getLegalActions: (state, playerId) => {
    if (state.status === "WAITING") {
      const seated = seatedPlayerIds(state);
      return seated.length >= MIN_PLAYERS && seated.includes(playerId)
        ? [{ type: "START", playerId }]
        : [];
    }
    if (state.status !== "PLAYING") return [];
    return TexasHoldemRuleset.getLegalActions(state.hand, playerId);
  },
};
