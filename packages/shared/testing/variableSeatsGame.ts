// packages/shared/testing/variableSeatsGame.ts
//
// テスト用の小さなゲーム: 2〜4 人が順に ADD を指し、6 回で終わる（最後に指した人の勝ち）。
// 席の数はホストのカスタムマッチと同じ書き方（options.playersConfig の長さ。無ければ 2）で決める。
// 席の数を道具が正しく伝えているか（既定の 2 席より多い人数でも着席できるか）を確かめるのに使う。
import { z } from "zod";
import type {
  AnyGameDefinition,
  BaseGameAction,
  BaseGameState,
  IAITensorAdapter,
} from "@engine/sdk";

export interface VariableSeatsState extends BaseGameState {
  count: number;
  last: string | null;
}

const seatsOf = (options?: Record<string, unknown>) =>
  Array.isArray(options?.playersConfig) && options.playersConfig.length > 0
    ? options.playersConfig.length
    : 2;

const seated = (state: VariableSeatsState) =>
  Object.values(state.players ?? {}).filter((p): p is string => typeof p === "string");

/** 手番の人（開始直後は席 1 の人） */
const turnOf = (state: VariableSeatsState) =>
  state.activePlayers?.[0] ?? (state.players?.["1"] as string | undefined);

export const variableSeatsRuleset = {
  getInitialState: (options?: Record<string, unknown>): VariableSeatsState => ({
    status: "WAITING",
    players: Object.fromEntries(
      Array.from({ length: seatsOf(options) }, (_, i) => [String(i + 1), null]),
    ),
    activePlayers: [],
    version: 0,
    hash: "",
    count: 0,
    last: null,
  }),
  usesRng: false,
  actionSchema: z.object({ type: z.literal("ADD") }),
  isValidAction: (state: VariableSeatsState, action: BaseGameAction) =>
    state.status === "PLAYING" && action.type === "ADD" && turnOf(state) === action.playerId,
  reduce: (state: VariableSeatsState, action: BaseGameAction): VariableSeatsState => {
    const players = seated(state);
    const count = state.count + 1;
    const next = players[(players.indexOf(action.playerId ?? "") + 1) % players.length]!;
    return {
      ...state,
      count,
      last: action.playerId ?? null,
      activePlayers: count >= 6 ? [] : [next],
      status: count >= 6 ? "FINISHED" : state.status,
    };
  },
  checkWinCondition: (state: VariableSeatsState) =>
    state.count >= 6 && state.last
      ? { isFinished: true, winnerIds: [state.last] }
      : { isFinished: false },
  getLegalActions: (state: VariableSeatsState, playerId: string) =>
    state.status === "PLAYING" && turnOf(state) === playerId ? [{ type: "ADD", playerId }] : [],
};

export const variableSeatsGame = {
  type: "variable_seats",
  version: "1.0.0",
  name: "Variable seats",
  description: "",
  emoji: "",
  minPlayers: 2,
  maxPlayers: 4,
  ruleset: variableSeatsRuleset,
} as unknown as AnyGameDefinition;

export const variableSeatsAdapter: IAITensorAdapter<BaseGameState, BaseGameAction> = {
  encodeState: (state) => [(state as VariableSeatsState).count],
  encodeLegalActions: (state, playerId) =>
    variableSeatsRuleset.getLegalActions(state as VariableSeatsState, playerId).map(() => 0),
  decodeAction: (_state, _id, playerId) => ({ type: "ADD", playerId }),
};
