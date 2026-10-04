// extensions/twin-mirror/rules/TwinMirrorRuleset.test.ts
import { describe, expect, test } from "bun:test";
import {
  createTwinMirrorRuleset,
  starsFor,
  type TwinMirrorAction,
  type TwinMirrorState,
} from "@engine/ext-twin-mirror/rules/TwinMirrorRuleset";
import type { TwinMirrorCatalog } from "@engine/ext-twin-mirror/rules/catalog";
import {
  mirror,
  parseStage,
  solve,
  step,
  type Direction,
  type Pair,
} from "@engine/ext-twin-mirror/rules/board";
import { generateStage } from "@engine/ext-twin-mirror/rules/generator";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";

const at = (row: number, col: number) => ({ row, col });
const pair = (a: [number, number], b: [number, number]): Pair => ({ a: at(...a), b: at(...b) });

describe("board: 動き", () => {
  const { board } = parseStage(["A...B", ".#...", "a...b"]);

  test("B は左右だけ反対に動く", () => {
    expect(mirror("left")).toBe("right");
    expect(mirror("up")).toBe("up");
    expect(step(board, pair([0, 2], [0, 3]), "left")).toEqual(pair([0, 1], [0, 4]));
    expect(step(board, pair([0, 2], [0, 3]), "down")).toEqual(pair([1, 2], [1, 3]));
  });

  test("壁・盤のはしに向かうコマだけ止まる", () => {
    // A は (1,1) の壁で止まり、B だけ下がる
    expect(step(board, pair([0, 1], [0, 4]), "down")).toEqual(pair([0, 1], [1, 4]));
    // A は左はしで止まり、B は右へ
    expect(step(board, pair([0, 0], [0, 2]), "left")).toEqual(pair([0, 0], [0, 3]));
  });

  test("同じマスへ進む・入れ替わる動きは 2 つとも止まり、止まったコマのマスへは進めない", () => {
    expect(step(board, pair([2, 1], [2, 3]), "right")).toEqual(pair([2, 1], [2, 3]));
    expect(step(board, pair([2, 1], [2, 2]), "right")).toEqual(pair([2, 1], [2, 2]));
    // B は下はしで止まる → 真上の A も B のマスへ進めない
    expect(step(board, pair([1, 3], [2, 3]), "down")).toEqual(pair([1, 3], [2, 3]));
    // B が動いて空けたマスへは A が進める
    expect(step(board, pair([0, 3], [1, 3]), "down")).toEqual(pair([1, 3], [2, 3]));
  });

  test("最短手数と 1 手目", () => {
    const s = parseStage([".....", ".A.B#", ".....", ".....", "a..b."]);
    expect(solve(s.board, s.start, s.goals)).toEqual({ moves: 4, first: "left" });
  });

  test("生成したステージは同じシードなら同じで、最短手数が範囲に入る", () => {
    const spec = { width: 6, height: 6, density: 0.25, minMoves: 9, maxMoves: 14 };
    const x = generateStage(spec, new MersenneTwisterRNG(5));
    expect(generateStage(spec, new MersenneTwisterRNG(5))).toEqual(x);
    const par = solve(x.board, x.start, x.goals)!.moves;
    expect(par).toBeGreaterThanOrEqual(9);
    expect(par).toBeLessThanOrEqual(14);
  });
});

// ルールはステージ集を受け取るだけなので、テスト用の小さなステージ集で確かめる
const CATALOG: TwinMirrorCatalog = {
  tiers: [{ id: "tiny", width: 4, height: 4, density: 0.2, minMoves: 2, maxMoves: 5 }],
  stages: [
    // 左で A だけ動き、下 1 回でゴール（最短 2 手）
    { id: "s1", tier: "tiny", rows: [".A.B#", "a..b."] },
    { id: "s2", tier: "tiny", rows: ["A..B", "....", "a..b"] },
  ],
};
const ruleset = createTwinMirrorRuleset(CATALOG);
const rng = () => new MersenneTwisterRNG(7);

function playing(options: { stageId?: string } = {}): TwinMirrorState {
  return {
    ...ruleset.getInitialState(options, rng()),
    status: "PLAYING",
    players: { "1": "P" },
    activePlayers: ["P"],
  };
}
const act = (state: TwinMirrorState, action: TwinMirrorAction) => {
  expect(ruleset.isValidAction(state, action)).toBe(true);
  return ruleset.reduce(state, action, rng());
};
const move = (direction: Direction): TwinMirrorAction => ({
  type: "MOVE",
  playerId: "P",
  direction,
});

describe("TwinMirrorRuleset", () => {
  test("ステージを選ぶまでは動かせない。選ぶと最短手数つきで始まる", () => {
    const s = playing();
    expect(ruleset.isValidAction(s, move("left"))).toBe(false);
    expect(ruleset.explainInvalidAction?.(s, move("left"))).toEqual({ code: "NO_STAGE" });
    const next = act(s, { type: "SELECT_STAGE", playerId: "P", stageId: "s1" });
    expect(next.stage).toMatchObject({ id: "s1", par: 2 });
    expect(next.pos).toEqual(pair([0, 1], [0, 3]));
  });

  test("知らないステージは選べない", () => {
    const bad: TwinMirrorAction = { type: "SELECT_STAGE", playerId: "P", stageId: "nope" };
    expect(ruleset.isValidAction(playing(), bad)).toBe(false);
    expect(ruleset.explainInvalidAction?.(playing(), bad)).toEqual({ code: "UNKNOWN_STAGE" });
    expect(ruleset.isValidAction(playing(), { ...bad, stageId: "random:nope" })).toBe(false);
  });

  test("最短で解くと ★3、部屋は終わらず次を選べる。解いた盤は動かせない", () => {
    let s = act(playing(), { type: "SELECT_STAGE", playerId: "P", stageId: "s1" });
    s = act(s, move("left"));
    s = act(s, move("down"));
    expect(s).toMatchObject({ solved: true, stars: 3, moves: 2, cleared: { s1: 3 } });
    expect(ruleset.checkWinCondition(s).isFinished).toBe(false);
    expect(ruleset.explainInvalidAction?.(s, move("up"))).toEqual({ code: "ALREADY_SOLVED" });
    s = act(s, { type: "SELECT_STAGE", playerId: "P", stageId: "s2" });
    expect(s).toMatchObject({ solved: false, moves: 0, cleared: { s1: 3 } });
  });

  test("どちらも動かない手は不正。1 手戻す・やり直す", () => {
    let s = playing({ stageId: "s1" });
    // 上: どちらも上のはしで止まる
    expect(ruleset.isValidAction(s, move("up"))).toBe(false);
    expect(ruleset.explainInvalidAction?.(s, move("up"))).toEqual({ code: "BLOCKED" });
    expect(ruleset.isValidAction(s, { type: "UNDO", playerId: "P" })).toBe(false);

    s = act(s, move("down"));
    s = act(s, move("left"));
    expect(s.moves).toBe(2);
    s = act(s, { type: "UNDO", playerId: "P" });
    expect(s).toMatchObject({ moves: 1, pos: pair([1, 1], [1, 3]) });
    s = act(s, { type: "RESET", playerId: "P" });
    expect(s).toMatchObject({ moves: 0, pos: pair([0, 1], [0, 3]), history: [] });
  });

  test("ヒントは最短の 1 手目を出し、使うと ★1。行き止まりなら stuck", () => {
    let s = act(playing({ stageId: "s1" }), { type: "HINT", playerId: "P" });
    expect(s).toMatchObject({ hint: "left", hintsUsed: 1 });
    s = act(s, move("left"));
    expect(s.hint).toBeNull();
    s = act(s, move("down"));
    expect(s).toMatchObject({ solved: true, stars: 1 });

    // 行き止まり: 2 つのゴールが同じマス（コマは重なれないので決してそろわない）
    let stuck = playing({ stageId: "s2" });
    stuck = { ...stuck, stage: { ...stuck.stage!, goals: pair([2, 0], [2, 0]) } };
    stuck = act(stuck, { type: "HINT", playerId: "P" });
    expect(stuck.hint).toBe("stuck");
  });

  test("星: 最短 3・1.5 倍まで 2・それより多いと 1", () => {
    expect(starsFor(10, 10, 0)).toBe(3);
    expect(starsFor(15, 10, 0)).toBe(2);
    expect(starsFor(16, 10, 0)).toBe(1);
    expect(starsFor(10, 10, 1)).toBe(1);
  });

  test("おまかせは難易度の条件で作られる", () => {
    const s = act(playing(), { type: "SELECT_STAGE", playerId: "P", stageId: "random:tiny" });
    expect(s.stage).toMatchObject({ id: "random:tiny", tier: "tiny" });
    expect(s.stage!.par).toBeGreaterThanOrEqual(1);
    expect(s.stage!.par).toBeLessThanOrEqual(5);
  });

  test("合法手は動く向きだけ（右は 2 つが同じマスへ進もうとして止まる）", () => {
    const s = playing({ stageId: "s1" });
    const legal = ruleset.getLegalActions(s, "P");
    expect(
      legal.filter((a) => a.type === "MOVE").map((a) => a.type === "MOVE" && a.direction),
    ).toEqual(["down", "left"]);
    expect(legal.some((a) => a.type === "UNDO" || a.type === "RESET")).toBe(false);
    expect(legal.some((a) => a.type === "HINT")).toBe(true);
    for (const a of legal) expect(ruleset.isValidAction(s, a)).toBe(true);
  });
});
