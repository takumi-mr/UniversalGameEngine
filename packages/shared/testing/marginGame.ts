// packages/shared/testing/marginGame.ts
//
// テスト用の小さなゲーム: 席 1 の人が 1 回だけ SMALL か BIG を選んで終わる。どちらを選んでも勝つのは席 1 の人で、
// 利得（GameResult.scores）だけが違う（既定: SMALL は +1 / −1、BIG は +5 / −5。範囲は ±5）。
// 勝敗だけを見る AI には SMALL と BIG の差が見えないが、利得を見る AI は BIG を選ぶ（利得ベクトルの検算に使う）。
import { z } from "zod";
import type {
  AnyGameDefinition,
  BaseGameAction,
  BaseGameState,
  GameResult,
  IAITensorAdapter,
  ScoreRange,
} from "@engine/sdk";

export interface MarginState extends BaseGameState {
  picked: "SMALL" | "BIG" | null;
}

export interface MarginGameOptions {
  /** 選んだ手ごとの（席 1, 席 2）の利得 */
  payoff?: (pick: "SMALL" | "BIG") => [number, number];
  /** 利得の範囲（undefined なら scoreRange を書かない） */
  range?: ScoreRange | null;
  /** 利得を返さない（勝敗だけのゲーム。既定の比較用） */
  withoutScores?: boolean;
}

const defaultPayoff = (pick: "SMALL" | "BIG"): [number, number] =>
  pick === "BIG" ? [5, -5] : [1, -1];

export function makeMarginRuleset(options: MarginGameOptions = {}) {
  const payoff = options.payoff ?? defaultPayoff;
  const range = options.range === undefined ? { min: -5, max: 5 } : options.range;
  const first = (state: MarginState) => state.players?.["1"] as string | undefined;
  const second = (state: MarginState) => state.players?.["2"] as string | undefined;
  const turnOf = (state: MarginState) => state.activePlayers?.[0] ?? first(state);

  return {
    getInitialState: (): MarginState => ({
      status: "WAITING",
      players: { "1": null, "2": null },
      activePlayers: [],
      version: 0,
      hash: "",
      picked: null,
    }),
    usesRng: false,
    ...(range ? { scoreRange: range } : {}),
    actionSchema: z.object({ type: z.literal("PICK"), pick: z.enum(["SMALL", "BIG"]) }),
    isValidAction: (state: MarginState, action: BaseGameAction & { pick?: string }) =>
      state.status === "PLAYING" &&
      action.type === "PICK" &&
      state.picked === null &&
      turnOf(state) === action.playerId &&
      (action.pick === "SMALL" || action.pick === "BIG"),
    reduce: (state: MarginState, action: BaseGameAction & { pick?: "SMALL" | "BIG" }) => ({
      ...state,
      picked: action.pick ?? "SMALL",
      activePlayers: [],
      status: "FINISHED" as const,
    }),
    checkWinCondition: (state: MarginState): GameResult => {
      if (!state.picked) return { isFinished: false };
      const winner = first(state)!;
      const [a, b] = payoff(state.picked);
      return {
        isFinished: true,
        winnerIds: [winner],
        ...(options.withoutScores ? {} : { scores: { [winner]: a, [second(state)!]: b } }),
      };
    },
    getLegalActions: (state: MarginState, playerId: string) =>
      state.status === "PLAYING" && state.picked === null && turnOf(state) === playerId
        ? [
            { type: "PICK", pick: "SMALL", playerId },
            { type: "PICK", pick: "BIG", playerId },
          ]
        : [],
  };
}

export const marginRuleset = makeMarginRuleset();

export function makeMarginGame(options: MarginGameOptions = {}): AnyGameDefinition {
  return {
    type: "margin",
    version: "1.0.0",
    name: "Margin",
    description: "",
    emoji: "",
    minPlayers: 2,
    maxPlayers: 2,
    ruleset: makeMarginRuleset(options),
  } as unknown as AnyGameDefinition;
}

export const marginAdapter: IAITensorAdapter<BaseGameState, BaseGameAction> = {
  encodeState: (state) => [(state as MarginState).picked ? 1 : 0],
  encodeLegalActions: (state, playerId) =>
    makeMarginRuleset()
      .getLegalActions(state as MarginState, playerId)
      .map((_, i) => i),
  decodeAction: (_state, id, playerId) => ({
    type: "PICK",
    pick: id === 1 ? "BIG" : "SMALL",
    playerId,
  }),
};
