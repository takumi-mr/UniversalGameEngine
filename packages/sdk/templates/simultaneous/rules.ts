// ルール（GameRuleset）。フロントとバックエンドの両方で動くので、@engine/sdk 以外のエンジン実装・UI に依存しない。
//
// 雛形のゲーム: ユニーク最大（2〜4 人）。全員が 1〜N の札を持ち、毎ラウンド 1 枚を伏せて同時に出す。
// そろったら一斉に開き、「他の誰とも重ならなかった数」のうち一番大きい数を出した人が 1 点。
// 出した札は戻らない。札が尽きたら（N ラウンド後）点の多い人の勝ち。
//
// 全員が同時に伏せて選ぶゲームの書き方の例:
//   - 同時手番は defineFlowRuleset の turn: { active: "all" }。全員が出し終えるとフェーズが終わる（endIf → onEnd で開く）
//   - 出した札は本人にだけ見える Secret にする。手札から抜くのは開いた後（先に抜くと、公開の手札の差で何を出したか分かる）
//   - アクションそのもの（PICK の card）にも秘密があるので、maskAction で他の人・観戦者には配らない
//   - 決定化（determinizer.ts）で、相手の伏せた札を「相手の手札にある札」で埋める
import { z } from "zod";
import { createSecret, defineFlowRuleset, type FlowState, type Secret } from "@engine/sdk";

/** 手札（= ラウンド数）の既定と、部屋作成時に選べる範囲（index.ts の createOptions） */
export const DEFAULT_HAND_SIZE = 5;
export const MIN_HAND_SIZE = 3;
export const MAX_HAND_SIZE = 9;

export interface UniqueOptions {
  handSize?: number;
}

/** 開いたラウンドの結果（全員に見える） */
export interface UniqueRoundResult {
  picks: Record<string, number>;
  /** 点を取った人。重ならない数が無ければ null */
  winner: string | null;
}

export interface UniqueState extends FlowState {
  handSize: number;
  /** 残りの札（playerId ごと。全員に見える: 出した札は開いた後に分かるので） */
  remaining: Record<string, number[]>;
  /** 今のラウンドに伏せて出した札。本人にだけ見え、他の人・観戦者には "?" */
  picks: Record<string, Secret<number>>;
  scores: Record<string, number>;
  /** 何ラウンド目か（1 始まり。handSize を超えたら終局） */
  round: number;
  lastRound?: UniqueRoundResult;
  resigned?: string;
}

export type UniqueAction =
  | { type: "PICK"; card: number; playerId?: string; timestamp?: number }
  | { type: "RESIGN"; playerId?: string; timestamp?: number };

// クライアントから届くアクションの形。playerId / timestamp はサーバーが付けるので含めない
const UniqueActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("PICK"), card: z.number().int().min(1).max(MAX_HAND_SIZE) }),
  z.object({ type: z.literal("RESIGN") }),
]);

const cardsUpTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** 重ならなかった数のうち一番大きい数を出した人（いなければ null） */
export function roundWinner(picks: Record<string, number>): string | null {
  const counts = new Map<number, number>();
  for (const card of Object.values(picks)) counts.set(card, (counts.get(card) ?? 0) + 1);
  let best: { id: string; card: number } | null = null;
  for (const [id, card] of Object.entries(picks)) {
    if (counts.get(card) === 1 && (!best || card > best.card)) best = { id, card };
  }
  return best?.id ?? null;
}

/** そろった札を開く: 点を数え、出した札を手札から抜いて、次のラウンドへ */
const reveal = (state: UniqueState): UniqueState => {
  const picks = Object.fromEntries(
    Object.entries(state.picks).map(([id, secret]) => [id, secret.value]),
  );
  const winner = roundWinner(picks);
  return {
    ...state,
    remaining: Object.fromEntries(
      Object.entries(state.remaining).map(([id, hand]) => [
        id,
        hand.filter((c) => c !== picks[id]),
      ]),
    ),
    picks: {},
    scores: winner ? { ...state.scores, [winner]: (state.scores[winner] ?? 0) + 1 } : state.scores,
    round: state.round + 1,
    lastRound: { picks, winner },
  };
};

export const UniqueRuleset = defineFlowRuleset<UniqueState, UniqueAction, UniqueOptions>({
  // 初期状態（flow はヘルパーが足す）。手札を配るのは開始時（onStart）
  setup: (options) => ({
    status: "WAITING",
    // 4 席。2 人以上座れば開始できる（minPlayers）
    players: { "1": null, "2": null, "3": null, "4": null },
    activePlayers: [],
    handSize: options?.handSize ?? DEFAULT_HAND_SIZE,
    remaining: {},
    picks: {},
    scores: {},
    round: 1,
  }),
  minPlayers: 2,
  // 乱数を使わないゲームは false（フロントがシード入力欄を出さない）
  usesRng: false,
  actionSchema: UniqueActionSchema,

  // 開始時: 着席した人（flow.playOrder）に 1〜N の札を配る
  onStart: (state, ctx) => ({
    ...state,
    remaining: Object.fromEntries(ctx.flow.playOrder.map((id) => [id, cardsUpTo(state.handSize)])),
    scores: Object.fromEntries(ctx.flow.playOrder.map((id) => [id, 0])),
  }),

  // どのフェーズでも、手番でなくても投了できる。enumerate を書かないので AI の候補には入らない
  moves: {
    RESIGN: {
      anytime: true,
      apply: (state, _action, ctx) => ({ ...state, resigned: ctx.playerId }),
    },
  },

  phases: {
    pick: {
      // 全員が同時に 1 枚ずつ出す。出した人から手番を外し、全員がそろうとフェーズを終える
      turn: { active: "all" },
      moves: {
        PICK: {
          isValid: (state, action, ctx) =>
            (state.remaining[ctx.playerId ?? ""] ?? []).includes(action.card),
          enumerate: (state, playerId) =>
            (state.remaining[playerId] ?? []).map((card) => ({ type: "PICK" as const, card })),
          // 出した札は本人にだけ見える Secret にする（手札からはまだ抜かない）
          apply: (state, action, ctx) => ({
            ...state,
            picks: { ...state.picks, [ctx.playerId]: createSecret(action.card, [ctx.playerId]) },
          }),
        },
      },
      endIf: (state) => Object.keys(state.picks).length === state.flow.playOrder.length,
      onEnd: reveal,
      // 同じフェーズを次のラウンドとして始め直す
      next: "pick",
    },
  },

  // 時間切れのときに代わりに出す札: いちばん小さい札
  getTimeoutAction: (state, playerId) => {
    const lowest = Math.min(...(state.remaining[playerId] ?? []));
    return Number.isFinite(lowest) ? { type: "PICK", card: lowest } : null;
  },

  // 出した数は手そのものに入っているので、他の人・観戦者には PICK を配らない（伏せたことは状態の "?" で分かる）
  maskAction: (_state, action) => (action.type === "PICK" ? null : action),

  // 状態だけから判定する（status を見ない）。開始前は playOrder が空なので決着しない
  checkWinCondition: (state) => {
    const order = state.flow.playOrder;
    if (order.length === 0) return { isFinished: false };
    if (!state.resigned && state.round <= state.handSize) return { isFinished: false };
    const ids = order.filter((id) => id !== state.resigned);
    const best = Math.max(...ids.map((id) => state.scores[id] ?? 0));
    const winnerIds = ids.filter((id) => (state.scores[id] ?? 0) === best);
    return { isFinished: true, winnerIds, message: `${winnerIds.join(", ")} wins (${best})` };
  },
});
