// extensions/one-stroke/rules/OneStrokeRuleset.test.ts
import { describe, expect, test } from "bun:test";
import {
  createOneStrokeRuleset,
  hintFor,
  starsFor,
  type OneStrokeAction,
  type OneStrokeState,
} from "@engine/ext-one-stroke/rules/OneStrokeRuleset";
import type { OneStrokeCatalog } from "@engine/ext-one-stroke/rules/catalog";
import {
  formatGrid,
  generateGrid,
  isComplete,
  isValidPath,
  movesOf,
  parseGrid,
  pathOf,
  search,
} from "@engine/ext-one-stroke/rules/grid";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";

// 0 1 2
// 3 # 5
// 6 7 8
const ring = parseGrid(["S..", ".#.", "..."]);

// 4×4 の何もない盤（左下がスタート）
//  0  1  2  3
//  4  5  6  7
//  8  9 10 11
// 12 13 14 15
const open4 = parseGrid(["....", "....", "....", "S..."]);

describe("grid", () => {
  test("線はスタートから、となりへ、同じマスを通らずに", () => {
    expect(isValidPath(ring, [0, 1, 2, 5])).toBe(true);
    expect(isValidPath(ring, [1, 2])).toBe(false); // スタートからでない
    expect(isValidPath(ring, [0, 4])).toBe(false); // 通れないマス
    expect(isValidPath(ring, [0, 2])).toBe(false); // となりでない
    expect(isValidPath(ring, [0, 1, 0])).toBe(false); // 同じマス
    expect(isComplete(ring, [0, 3, 6, 7, 8, 5, 2, 1])).toBe(true);
    expect(isComplete(ring, [0, 3, 6, 7, 8, 5, 2])).toBe(false);
  });

  test("解を探す・数える。続きの無い線では 0", () => {
    expect(search(ring, [0], { limit: 10 }).count).toBe(2);
    // 12 → 13 → 9 → 8 で左下の角（12 のとなり）は使い切ったが、4 列目へ戻れない形
    expect(search(open4, [12, 13, 9, 5, 4, 8]).count).toBe(0);
    expect(search(open4, [12, 8]).count).toBeGreaterThan(0);
  });

  test("RRDL の表し方と、盤の文字列", () => {
    expect(movesOf(ring, [0, 3, 6, 7])).toBe("DDR");
    expect(pathOf(ring, "DDR")).toEqual([0, 3, 6, 7]);
    expect(formatGrid(ring)).toEqual(["S..", ".#.", "..."]);
  });

  test("生成したステージは、同じシードなら同じで、生成した線で解ける", () => {
    const spec = { width: 6, height: 6, blockRatio: 0.12 };
    const a = generateGrid(spec, new MersenneTwisterRNG(4));
    expect(generateGrid(spec, new MersenneTwisterRNG(4))).toEqual(a);
    expect(isComplete(a.grid, a.solution)).toBe(true);
  });
});

const CATALOG: OneStrokeCatalog = {
  tiers: [{ id: "tiny", width: 4, height: 4, blockRatio: 0.12 }],
  stages: [
    { id: "ring", tier: "tiny", rows: ["S..", ".#.", "..."], solution: "DDRRUUL" },
    { id: "line", tier: "tiny", rows: ["S.."], solution: "RR" },
  ],
};
const ruleset = createOneStrokeRuleset(CATALOG);
const rng = () => new MersenneTwisterRNG(7);

function playing(options: { stageId?: string } = {}): OneStrokeState {
  return {
    ...ruleset.getInitialState(options, rng()),
    status: "PLAYING",
    players: { "1": "P" },
    activePlayers: ["P"],
  };
}
const act = (state: OneStrokeState, action: OneStrokeAction) => {
  expect(ruleset.isValidAction(state, action)).toBe(true);
  return ruleset.reduce(state, action, rng());
};
const draw = (keep: number, cells: number[]): OneStrokeAction => ({
  type: "DRAW",
  playerId: "P",
  keep,
  cells,
});

describe("OneStrokeRuleset", () => {
  test("ステージを選ぶまでは引けない。選ぶとスタートだけの線で始まる", () => {
    const s = playing();
    expect(ruleset.explainInvalidAction?.(s, draw(1, [1]))).toEqual({ code: "NO_STAGE" });
    const next = act(s, { type: "SELECT_STAGE", playerId: "P", stageId: "ring" });
    expect(next).toMatchObject({ path: [0], stage: { id: "ring", cells: 8 } });
    const bad: OneStrokeAction = { type: "SELECT_STAGE", playerId: "P", stageId: "nope" };
    expect(ruleset.explainInvalidAction?.(s, bad)).toEqual({ code: "UNKNOWN_STAGE" });
  });

  test("解の 1 つは誰にも見えない（Secret）", () => {
    const s = playing({ stageId: "ring" });
    expect(s.solution?.value).toEqual([0, 3, 6, 7, 8, 5, 2, 1]);
    expect(s.solution?.visibleTo).toEqual([]);
  });

  test("なぞりでまとめてのばし・戻す。全部通るとクリア（★3）、部屋は終わらない", () => {
    let s = playing({ stageId: "ring" });
    s = act(s, draw(1, [1, 2, 5]));
    expect(s.path).toEqual([0, 1, 2, 5]);
    // スタートまで戻して別の道へ
    s = act(s, draw(1, []));
    expect(s.path).toEqual([0]);
    s = act(s, draw(1, [3, 6, 7, 8, 5, 2, 1]));
    expect(s).toMatchObject({ solved: true, stars: 3, cleared: { ring: 3 } });
    expect(ruleset.checkWinCondition(s).isFinished).toBe(false);
    expect(ruleset.explainInvalidAction?.(s, draw(1, []))).toEqual({ code: "ALREADY_SOLVED" });
  });

  test("通ったマス・となりでないマスへは引けない。何も変わらない手も不正", () => {
    let s = playing({ stageId: "ring" });
    s = act(s, draw(1, [1, 2]));
    expect(ruleset.explainInvalidAction?.(s, draw(3, [1]))).toEqual({ code: "VISITED" });
    expect(ruleset.explainInvalidAction?.(s, draw(3, [8]))).toEqual({ code: "NOT_ADJACENT" });
    expect(ruleset.isValidAction(s, draw(3, []))).toBe(false);
    expect(ruleset.isValidAction(s, draw(4, []))).toBe(false);
    s = act(s, { type: "RESET", playerId: "P" });
    expect(s.path).toEqual([0]);
  });

  test("ヒント: 続きで解けるなら次のマス、解けないなら戻る先。使うと星がへる", () => {
    let s = act(playing({ stageId: "ring" }), { type: "HINT", playerId: "P" });
    expect(s.hint).toEqual({ next: 3 });
    expect(s.hintsUsed).toBe(1);
    s = act(s, draw(1, [3]));
    expect(s.hint).toBeNull();

    const stage = { ...open4, id: "x", tier: "tiny", cells: 16 };
    const stored = pathOf(open4, "UUURDDDRUUURDDD");
    // 続きの無い線 → 用意した解と同じところ（スタートの次の 1 マス）まで戻る
    expect(hintFor(stage, [12, 13, 9, 5, 4, 8], stored)).toEqual({ back: 1 });
    expect(hintFor(stage, [12, 8], undefined)).toEqual({ next: expect.any(Number) });
    expect([starsFor(0), starsFor(1), starsFor(2)]).toEqual([3, 2, 1]);
  });

  test("おまかせは難易度の大きさで作られ、作った線が解になる", () => {
    const s = act(playing(), { type: "SELECT_STAGE", playerId: "P", stageId: "random:tiny" });
    expect(s.stage).toMatchObject({ id: "random:tiny", width: 4, height: 4 });
    expect(isComplete(s.stage!, s.solution!.value)).toBe(true);
  });

  test("合法手: 1 マスのばす・1 マス戻す・やり直す・ヒント（すべて isValidAction を通る）", () => {
    const s = act(playing({ stageId: "ring" }), draw(1, [1]));
    const legal = ruleset.getLegalActions(s, "P");
    const draws: OneStrokeAction[] = legal.filter((a) => a.type === "DRAW");
    expect(draws).toEqual([draw(2, [2]), draw(1, [])]);
    for (const a of legal) expect(ruleset.isValidAction(s, a)).toBe(true);
  });
});
