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

// --- 複数の評価器の比較 ---

/** 同時に並べられる評価器の数（色の区別がつく範囲。グラフの系列の上限） */
export const MAX_EVALUATORS = 4;

/** 評価器ごとの、その局面の評価（解析していない・評価できない評価器は moves が null） */
export interface EvaluatorMoves {
  evaluator: string;
  moves: MoveEval[] | null;
}

/** 候補手の比較表の 1 行 */
export interface CompareRow {
  key: string;
  action: BaseGameAction;
  /** evaluators と同じ順の評価（その評価器が評価しなかった手は null） */
  values: (number | null)[];
  /** 評価器ごとの順位（1 が最善。評価しなかった手は null） */
  ranks: (number | null)[];
  /** 実際に指した手か */
  played: boolean;
}

const rankedMoves = (moves: MoveEval[]) =>
  moves.filter((m) => m.visits > 0).sort((a, b) => b.value - a.value || b.visits - a.visits);

/** 評価器が最善とする手のキー（評価が無ければ null） */
export function bestKeyOf(moves: MoveEval[] | null): string | null {
  const top = moves ? rankedMoves(moves)[0] : undefined;
  return top ? actionKey(top.action) : null;
}

/**
 * 局面の候補手を評価器ごとに並べた表。行は各評価器の上位 perEvaluator 手と実際に指した手の和集合で、
 * 主の評価器（entries[0]）の評価の高い順（主が評価しなかった手は後ろ）
 */
export function compareMoves(
  entries: EvaluatorMoves[],
  playedKey: string | null,
  perEvaluator = 3,
): CompareRow[] {
  const ranked = entries.map((e) => (e.moves ? rankedMoves(e.moves) : []));
  const rows = new Map<string, CompareRow>();
  const ensure = (action: BaseGameAction) => {
    const key = actionKey(action);
    let row = rows.get(key);
    if (!row) {
      row = {
        key,
        action,
        values: entries.map(() => null),
        ranks: entries.map(() => null),
        played: key === playedKey,
      };
      rows.set(key, row);
    }
    return row;
  };
  ranked.forEach((list) => list.slice(0, perEvaluator).forEach((m) => ensure(m.action)));
  if (playedKey) {
    for (const list of ranked) {
      const hit = list.find((m) => actionKey(m.action) === playedKey);
      if (hit) {
        ensure(hit.action);
        break;
      }
    }
  }
  ranked.forEach((list, e) =>
    list.forEach((m, i) => {
      const row = rows.get(actionKey(m.action));
      if (!row) return;
      row.values[e] = m.value;
      row.ranks[e] = i + 1;
    }),
  );
  return [...rows.values()].sort((a, b) => (b.values[0] ?? -1) - (a.values[0] ?? -1));
}

/** 2 つ以上の評価器が評価していて、最善手が評価器の間で分かれているか */
export function bestMovesDisagree(entries: EvaluatorMoves[]): boolean {
  const bests = entries.map((e) => bestKeyOf(e.moves)).filter((k): k is string => k !== null);
  return bests.length >= 2 && new Set(bests).size > 1;
}
