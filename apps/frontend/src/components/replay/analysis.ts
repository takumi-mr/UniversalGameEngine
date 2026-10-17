// リプレイの解析（局面ごとの AI 評価）の、画面側の純粋な部品。
// サーバーへ送る局面の表し方（本線の何手目 + 分岐の手）と、評価の集計（悪手の判定）を持つ。
import type { BaseGameAction } from "@engine/sdk";
import { actionKey, type ReplayNode } from "@engine/shared/replay/ReplayTree";

/** サーバーの MoveEvaluation / PositionAnalysis と同じ形（バックエンドを import しない） */
export interface MoveEval {
  action: BaseGameAction;
  visits: number;
  value: number;
}
export type PositionResult =
  | { ok: false }
  | { ok: true; terminal: true }
  | { ok: true; terminal: false; supported: false; actor: string }
  | { ok: true; terminal: false; supported: true; actor: string; moves: MoveEval[] };

export interface PositionRequest {
  step: number;
  branch?: BaseGameAction[];
}

type AnyNode = ReplayNode<never, BaseGameAction>;

/** 根からの道 path の最後のノードの局面を、サーバーに渡す形にする */
export function positionOf(
  path: Pick<AnyNode, "mainline" | "depth" | "action">[],
): PositionRequest {
  let m = 0;
  for (let i = 0; i < path.length; i++) if (path[i].mainline) m = i;
  const branch = path.slice(m + 1).map((n) => n.action as BaseGameAction);
  return branch.length > 0 ? { step: path[m].depth, branch } : { step: path[m].depth };
}

/** 1 手ごとの評価のまとめ（線の i 番目の局面で、次の手を指した結果） */
export interface MoveReview {
  /** 線の中の位置（局面の番号） */
  index: number;
  nodeId: string;
  actor: string;
  /** 局面での最善の評価（手番の人から見た 0..1） */
  best: number;
  /** 実際に指した手の評価。探索がその手を選んでいなければ null */
  played: number | null;
  /** best - played。評価できなければ null */
  loss: number | null;
}

/** 悪手とみなす損失（勝率で 20 ポイント） */
export const BLUNDER_LOSS = 0.2;

export function reviewLine(
  line: Pick<ReplayNode<never, BaseGameAction>, "id" | "action">[],
  results: ReadonlyMap<string, PositionResult>,
): MoveReview[] {
  const out: MoveReview[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    const res = results.get(line[i].id);
    if (!res || !res.ok || res.terminal || !res.supported) continue;
    const played = line[i + 1].action;
    const key = played ? actionKey(played) : null;
    const hit = key ? res.moves.find((m) => actionKey(m.action) === key) : undefined;
    const best = res.moves.reduce((acc, m) => (m.visits > 0 ? Math.max(acc, m.value) : acc), 0);
    const playedValue = hit && hit.visits > 0 ? hit.value : null;
    out.push({
      index: i,
      nodeId: line[i].id,
      actor: res.actor,
      best,
      played: playedValue,
      loss: playedValue === null ? null : Math.max(0, best - playedValue),
    });
  }
  return out;
}

/** 2 人の対局として、基準のプレイヤー ref から見た形勢（0..1）にする。3 人以上なら null */
export function perspective(
  reviews: MoveReview[],
  ref: string,
): { review: MoveReview; value: number }[] | null {
  const actors = new Set(reviews.map((r) => r.actor));
  if (actors.size > 2) return null;
  return reviews.map((review) => ({
    review,
    value: review.actor === ref ? review.best : 1 - review.best,
  }));
}
