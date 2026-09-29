// extensions/high-low/rules/HighLowMatchRuleset.ts
//
// ハイ＆ローの先取制の試合。1 ゲーム（5 点先取 or 山札切れ）は HighLowRuleset のまま入れ子に持ち、
// ゲームの勝ち数を数えて、先に targetWins 勝した人を勝ちにする（既定 2 = 3 本勝負）。
//
// - 先手はゲームごとに交代する（奇数ゲームは 1 人目、偶数ゲームは 2 人目が HighLow の Player 1 になる）
// - 引き分けのゲーム（山札切れで同点）はどちらの勝ちにも数えない
// - アクションは 1 ゲームのもの（GUESS）をそのまま受け取り、現在のゲームへ渡す。
//   ゲームが終わると結果を lastGame に残して、すぐ次のゲームを配る
//
// 進行: 空席の WAITING で始まり、エンジンの組み込み JOIN で 2 人が着席したら START で第 1 ゲームを配る。
import type { BaseGameState, GameRuleset, IGameRNG } from "@engine/sdk";
import {
  HighLowActionSchema,
  HighLowRuleset,
  type HighLowAction,
  type HighLowState,
} from "@engine/ext-high-low/rules/HighLowRuleset";

export const DEFAULT_TARGET_WINS = 2;

/** 終わったゲームの公開情報（次のゲームを配った後も結果を見せるため） */
export interface HighLowGameSummary {
  gameNumber: number;
  /** 勝者（引き分けなら空） */
  winnerId: string | null;
  /** playerId → そのゲームの得点 */
  scores: Record<string, number>;
  message?: string;
}

export interface HighLowMatchState extends BaseGameState {
  /** 先に何勝したら勝ちか */
  targetWins: number;
  /** 参加者（着席順） */
  playerIds: string[];
  /** playerId → 勝ち数 */
  wins: Record<string, number>;
  /** 進行中（終了後は最後）のゲームの番号（1 始まり。開始前は 0） */
  gameNumber: number;
  game: HighLowState;
  lastGame?: HighLowGameSummary;
  /** 終了時の勝者 */
  winnerIds?: string[];
}

export type HighLowMatchAction = HighLowAction;

export interface HighLowMatchOptions {
  // エンジンのシード（serverSeed / clientSeed）などもこのオブジェクトで渡される
  [key: string]: unknown;
  targetWins?: number;
}

function seatedPlayerIds(state: BaseGameState): string[] {
  return Object.values(state.players ?? {}).filter((id): id is string => typeof id === "string");
}

/** gameNumber 番目のゲームを配る（先手は交代） */
function dealGame(state: HighLowMatchState, gameNumber: number, rng?: IGameRNG): HighLowMatchState {
  const [a, b] = state.playerIds as [string, string];
  const [first, second] = gameNumber % 2 === 1 ? [a, b] : [b, a];
  const waiting: HighLowState = {
    ...HighLowRuleset.getInitialState(),
    players: { 1: first, 2: second },
  };
  const game = HighLowRuleset.reduce(waiting, { type: "START", playerId: first }, rng);
  return {
    ...state,
    gameNumber,
    game,
    activePlayers: game.activePlayers,
    turnDeadline: game.turnDeadline,
  };
}

export const HighLowMatchRuleset: GameRuleset<
  HighLowMatchState,
  HighLowMatchAction,
  HighLowMatchOptions
> = {
  getInitialState: (options = {}) => {
    const target = options.targetWins;
    return {
      status: "WAITING",
      players: { 1: null, 2: null },
      activePlayers: [],
      targetWins:
        typeof target === "number" && Number.isInteger(target) && target > 0
          ? target
          : DEFAULT_TARGET_WINS,
      playerIds: [],
      wins: {},
      gameNumber: 0,
      // 開始前のプレースホルダ（配る前の空のゲーム）
      game: HighLowRuleset.getInitialState(),
    };
  },

  // アクションは 1 ゲームのものをそのまま受け取る
  actionSchema: HighLowActionSchema,

  isValidAction: (state, action) => {
    if (action.type === "START") {
      return state.status === "WAITING" && seatedPlayerIds(state).length === 2;
    }
    if (state.status !== "PLAYING") return false;
    return HighLowRuleset.isValidAction(state.game, action);
  },

  reduce: (state, action, rng) => {
    if (action.type === "START") {
      const playerIds = seatedPlayerIds(state);
      const started = dealGame(
        {
          ...state,
          status: "PLAYING",
          playerIds,
          wins: Object.fromEntries(playerIds.map((id) => [id, 0])),
        },
        1,
        rng,
      );
      return { ...started, message: `Match started (first to ${state.targetWins} wins).` };
    }

    let game = HighLowRuleset.reduce(state.game, action, rng);
    const result = HighLowRuleset.checkWinCondition(game);
    if (!result.isFinished) {
      return {
        ...state,
        game,
        activePlayers: game.activePlayers,
        turnDeadline: game.turnDeadline,
      };
    }
    game = HighLowRuleset.applyWinResult!(game, result);

    // 同点（勝者が 2 人）は引き分けとして数えない
    const winnerId = result.winnerIds?.length === 1 ? result.winnerIds[0]! : null;
    const wins = { ...state.wins };
    if (winnerId) wins[winnerId] = (wins[winnerId] ?? 0) + 1;
    const scores: Record<string, number> = {};
    for (const slot of [1, 2] as const) {
      const id = game.players?.[slot];
      if (id) scores[id] = game.scores[slot];
    }
    const settled: HighLowMatchState = {
      ...state,
      wins,
      game,
      lastGame: { gameNumber: state.gameNumber, winnerId, scores, message: game.message },
    };

    if (winnerId && wins[winnerId]! >= state.targetWins) {
      return {
        ...settled,
        status: "FINISHED",
        winnerIds: [winnerId],
        activePlayers: [],
        turnDeadline: undefined,
        message: `${winnerId} wins the match (${state.playerIds.map((id) => wins[id]).join("-")}).`,
      };
    }
    const next = dealGame(settled, state.gameNumber + 1, rng);
    return {
      ...next,
      message: `Game ${state.gameNumber} ${winnerId ? `won by ${winnerId}` : "drawn"}. Game ${next.gameNumber} started.`,
    };
  },

  checkWinCondition: (state) =>
    state.status === "FINISHED"
      ? { isFinished: true, winnerIds: state.winnerIds ?? [], message: state.message }
      : { isFinished: false },

  applyWinResult: (state, winResult) => ({
    ...state,
    status: "FINISHED",
    message: winResult.message,
    activePlayers: [],
  }),

  getLegalActions: (state, playerId) => {
    if (state.status === "WAITING") {
      const start: HighLowMatchAction = { type: "START", playerId };
      return HighLowMatchRuleset.isValidAction(state, start) ? [start] : [];
    }
    if (state.status !== "PLAYING") return [];
    return HighLowRuleset.getLegalActions(state.game, playerId);
  },
};
