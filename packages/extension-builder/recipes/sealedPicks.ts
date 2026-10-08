// 全員が同時に伏せて選び、そろったら開く（2〜3 人。1〜3 を選び、他の人と重ならなければその数が点になる）
import { z } from "zod";
import {
  createSecret,
  defineFlowRuleset,
  type FlowState,
  type IAIStateDeterminizer,
  type Secret,
} from "@engine/sdk";

export const ROUNDS = 3;

export interface SealedState extends FlowState {
  /** 今のラウンド（1 始まり。ROUNDS を超えたら終局） */
  round: number;
  /** 今のラウンドの伏せた選択（本人にだけ見える） */
  picks: Record<string, Secret<number>>;
  /** 開いた選択（ラウンドごと。全員に見える） */
  revealed: Record<string, number>[];
  scores: Record<string, number>;
}

export type SealedAction = { type: "PICK"; value: number; playerId?: string };

export const SealedRuleset = defineFlowRuleset<SealedState, SealedAction>({
  // 席は最大人数ぶん作り、開始に要る人数を minPlayers に書く（GameDefinition.minPlayers と同じにする）
  setup: () => ({
    status: "WAITING",
    players: { "1": null, "2": null, "3": null },
    round: 1,
    picks: {},
    revealed: [],
    scores: {},
  }),
  minPlayers: 2,
  actionSchema: z.object({ type: z.literal("PICK"), value: z.number().int().min(1).max(3) }),
  // onStart の時点で flow.playOrder（着席した人）は決まっている
  onStart: (s) => ({ ...s, scores: Object.fromEntries(s.flow.playOrder.map((id) => [id, 0])) }),
  phases: {
    pick: {
      // 全員が同時に 1 回ずつ。指した人から手番を外す
      turn: { active: "all" },
      // ラウンドの始めに前の選択を片付ける（endIf はこの後にも確かめられるので、空にしておけばすぐには終わらない）
      onBegin: (s) => ({ ...s, picks: {} }),
      moves: {
        PICK: {
          enumerate: () => [1, 2, 3].map((value) => ({ type: "PICK" as const, value })),
          // 選んだ数は本人にだけ見える Secret にする
          apply: (s, a, ctx) => ({
            ...s,
            picks: { ...s.picks, [ctx.playerId]: createSecret(a.value, [ctx.playerId]) },
          }),
        },
      },
      // 全員がそろったらフェーズを終える → onEnd で開いて精算する
      endIf: (s) => Object.keys(s.picks).length === s.flow.playOrder.length,
      onEnd: (s) => {
        const picks = Object.fromEntries(Object.entries(s.picks).map(([id, p]) => [id, p.value]));
        const counts = new Map<number, number>();
        for (const v of Object.values(picks)) counts.set(v, (counts.get(v) ?? 0) + 1);
        const scores = { ...s.scores };
        for (const [id, v] of Object.entries(picks)) if (counts.get(v) === 1) scores[id]! += v;
        return { ...s, picks: {}, revealed: [...s.revealed, picks], scores, round: s.round + 1 };
      },
      // 同じフェーズを次のラウンドとして始め直す（onBegin が呼ばれる）
      next: "pick",
    },
  },
  // 選んだ数は手そのものに入っているので、他の人・観戦者には手を配らない（伏せた札は状態の "?" で分かる）
  maskAction: (_s, a) => (a.type === "PICK" ? null : a),
  // 状態だけから判定する（status は見ない。終局した後の状態でも呼ばれる）
  checkWinCondition: (s) => {
    if (s.round <= ROUNDS) return { isFinished: false };
    const best = Math.max(...Object.values(s.scores));
    return {
      isFinished: true,
      winnerIds: Object.keys(s.scores).filter((id) => s.scores[id] === best),
    };
  },
});

/**
 * 決定化: 探索 AI は見えない情報をここで埋めた状態で読む。マスク済みの状態では、自分の選択には数が、
 * 他の人の選択には "?" が入っている。"?" をありうる値で埋め、全員の選択を元と同じ visibleTo の Secret に包み直す
 */
export const SealedDeterminizer: IAIStateDeterminizer<SealedState> = {
  determinize(masked, _viewer, rng) {
    const picks = Object.fromEntries(
      Object.entries(masked.picks).map(([id, pick]) => {
        const seen: unknown = pick;
        // 探索 AI は必ず rng を渡す（直接呼んだときに無ければ決まった値で埋める）
        const value = typeof seen === "number" ? seen : 1 + Math.floor((rng?.nextFloat() ?? 0) * 3);
        return [id, createSecret(value, [id])];
      }),
    );
    return { ...masked, picks };
  },
};
