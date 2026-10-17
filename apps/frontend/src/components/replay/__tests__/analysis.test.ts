import { describe, it, expect } from "vitest";
import type { BaseGameAction } from "@engine/sdk";
import { actionKey } from "@engine/shared/replay/ReplayTree";
import {
  BLUNDER_LOSS,
  bestMovesDisagree,
  compareMoves,
  perspective,
  positionOf,
  reviewLine,
  type PositionResult,
} from "@/components/replay/analysis";

const act = (index: number, playerId = "p1") =>
  ({ type: "PLACE", index, playerId }) as BaseGameAction;
const node = (id: string, action: BaseGameAction | null, depth = 0, mainline = true) => ({
  id,
  action,
  depth,
  mainline,
});

describe("positionOf", () => {
  it("本線の局面は手数だけ、分岐の局面は本線の分岐点 + 分岐の手になる", () => {
    const main = [node("n0", null), node("n1", act(0), 1), node("n2", act(1), 2)];
    expect(positionOf(main)).toEqual({ step: 2 });
    const branch = [
      ...main.slice(0, 2),
      node("b1", act(5), 2, false),
      node("b2", act(6), 3, false),
    ];
    expect(positionOf(branch)).toEqual({ step: 1, branch: [act(5), act(6)] });
  });
});

describe("reviewLine", () => {
  const moves = (values: number[]) =>
    values.map((value, i) => ({ action: act(i), visits: value === 0 ? 0 : 10, value }));
  const supported = (actor: string, values: number[]): PositionResult => ({
    ok: true,
    terminal: false,
    supported: true,
    actor,
    moves: moves(values),
  });

  it("指した手の評価と最善との差を損失にし、評価できない局面は飛ばす", () => {
    const line = [node("a", null), node("b", act(1)), node("c", act(2)), node("d", act(0))];
    const results = new Map<string, PositionResult>([
      ["a", supported("p1", [0.5, 0.2, 0.9])], // 最善 0.9、指した手（1）は 0.2 → 損失 0.7
      ["b", { ok: false }],
      ["c", supported("p2", [0.4, 0.6, 0.7])], // 指した手（0）は 0.4 → 損失 0.3
    ]);
    const reviews = reviewLine(line, results);
    expect(reviews.map((r) => r.nodeId)).toEqual(["a", "c"]);
    expect(reviews[0].loss).toBeCloseTo(0.7);
    expect(reviews[1].loss).toBeCloseTo(0.3);
    expect(reviews.filter((r) => (r.loss ?? 0) >= BLUNDER_LOSS).length).toBe(2);
  });

  it("探索がその手を選んでいなければ損失は null", () => {
    const line = [node("a", null), node("b", act(0))];
    const [review] = reviewLine(line, new Map([["a", supported("p1", [0, 0.8])]]));
    expect(review.played).toBeNull();
    expect(review.loss).toBeNull();
    expect(review.best).toBeCloseTo(0.8);
  });
});

describe("perspective", () => {
  it("2 人なら基準のプレイヤーから見た形勢にそろえ、3 人以上なら null", () => {
    const r = (actor: string, best: number) => ({
      index: 0,
      nodeId: actor,
      actor,
      best,
      played: best,
      loss: 0,
    });
    const two = perspective([r("p1", 0.7), r("p2", 0.6)], "p1")!;
    expect(two.map((p) => p.value)).toEqual([0.7, expect.closeTo(0.4)]);
    expect(perspective([r("p1", 0.5), r("p2", 0.5), r("p3", 0.5)], "p1")).toBeNull();
  });
});

describe("compareMoves / bestMovesDisagree", () => {
  const ev = (evaluator: string, values: [number, number][]) => ({
    evaluator,
    moves: values.map(([index, value]) => ({ action: act(index), visits: 10, value })),
  });

  it("各評価器の上位と指した手を行にし、主の評価器の順に並べる", () => {
    const rows = compareMoves(
      [
        ev("builtin", [
          [0, 0.9],
          [1, 0.6],
          [2, 0.3],
          [3, 0.1],
        ]),
        ev("bot:a", [
          [3, 0.8],
          [0, 0.4],
        ]),
      ],
      actionKey(act(3)),
      2,
    );
    expect(rows.map((r) => (r.action as unknown as { index: number }).index)).toEqual([0, 1, 3]);
    expect(rows[0]).toMatchObject({ values: [0.9, 0.4], ranks: [1, 2], played: false });
    expect(rows[2]).toMatchObject({ values: [0.1, 0.8], ranks: [4, 1], played: true });
  });

  it("評価していない評価器は null、最善手が分かれたら disagree", () => {
    const a = ev("builtin", [
      [0, 0.9],
      [1, 0.2],
    ]);
    const same = ev("bot:a", [[0, 0.7]]);
    const other = ev("bot:b", [
      [1, 0.9],
      [0, 0.1],
    ]);
    expect(bestMovesDisagree([a, same])).toBe(false);
    expect(bestMovesDisagree([a, same, other])).toBe(true);
    expect(bestMovesDisagree([a, { evaluator: "bot:c", moves: null }])).toBe(false);
    const rows = compareMoves([a, { evaluator: "bot:c", moves: null }], null);
    expect(rows.every((r) => r.values[1] === null)).toBe(true);
  });
});
