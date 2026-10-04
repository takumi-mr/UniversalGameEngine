// extensions/nonogram/rules/NonogramRuleset.test.ts
import { describe, expect, test } from "bun:test";
import {
  createNonogramRuleset,
  type NonogramAction,
  type NonogramState,
} from "@engine/ext-nonogram/rules/NonogramRuleset";
import type { NonogramCatalog } from "@engine/ext-nonogram/rules/catalog";
import { cluesOf, isSolved, lineClue } from "@engine/ext-nonogram/rules/clues";
import { solveByLines, solveLine } from "@engine/ext-nonogram/rules/lineSolver";
import { generateRandomPicture } from "@engine/ext-nonogram/rules/generator";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";

// ルールは問題集を受け取るだけなので、テスト用の小さな問題集で確かめる
const CATALOG: NonogramCatalog = {
  tiers: [{ id: "tiny", width: 3, height: 3, density: 0.6 }],
  // prettier-ignore
  puzzles: [
    { id: "plus", tier: "tiny", picture: [".#.", "###", ".#."] },
    { id: "bar", tier: "tiny", picture: ["###", "...", "###"] },
  ],
};
const ruleset = createNonogramRuleset(CATALOG);
const rng = () => new MersenneTwisterRNG(7);

function playing(options: { puzzleId?: string } = {}): NonogramState {
  return {
    ...ruleset.getInitialState(options, rng()),
    status: "PLAYING",
    players: { "1": "P" },
    activePlayers: ["P"],
  };
}
const act = (state: NonogramState, action: NonogramAction) => {
  expect(ruleset.isValidAction(state, action)).toBe(true);
  return ruleset.reduce(state, action, rng());
};
const fill = (cells: [number, number][]): NonogramAction => ({
  type: "MARK",
  playerId: "P",
  cells: cells.map(([row, col]) => ({ row, col })),
  mark: "fill",
});

describe("clues", () => {
  test("つながった塗りマスの長さ。印や空白は区切り", () => {
    expect(lineClue("##.#x##")).toEqual([2, 1, 2]);
    expect(lineClue("..x..")).toEqual([]);
    expect(cluesOf(["#.", "##"])).toEqual({
      width: 2,
      height: 2,
      rowClues: [[1], [2]],
      colClues: [[2], [1]],
    });
  });

  test("解けたかはヒントとの照合（× は関係ない）", () => {
    const clues = cluesOf([".#.", "###", ".#."]);
    expect(isSolved(["x#x", "###", ".#."], clues)).toBe(true);
    expect(isSolved(["##.", "###", ".#."], clues)).toBe(false);
  });
});

describe("lineSolver", () => {
  test("重なり: 10 マスに 8 なら真ん中の 6 マスが決まる", () => {
    const line = solveLine([8], new Array(10).fill(-1));
    expect(line).toEqual([-1, -1, 1, 1, 1, 1, 1, 1, -1, -1]);
  });

  test("決まっているマスと矛盾すれば null", () => {
    expect(solveLine([3], [0, 1, 0, -1])).toBeNull();
  });

  test("答えが 2 つある問題は最後まで決まらない", () => {
    // 斜めの 2 マスは、どちらの対角線でも同じヒントになる
    expect(solveByLines(cluesOf(["#.", ".#"])).solved).toBe(false);
    expect(solveByLines(cluesOf([".#.", "###", ".#."])).solved).toBe(true);
  });

  test("おまかせ問題は同じシードなら同じで、必ずライン解法で解ける", () => {
    const spec = { width: 10, height: 10, density: 0.5 };
    const a = generateRandomPicture(spec, new MersenneTwisterRNG(3));
    expect(generateRandomPicture(spec, new MersenneTwisterRNG(3))).toEqual(a);
    expect(a).toHaveLength(10);
    expect(solveByLines(cluesOf(a)).solved).toBe(true);
  });
});

describe("NonogramRuleset", () => {
  test("問題を選ぶまでは塗れない。選ぶとヒントと空の盤が出る（正解の絵は状態に入らない）", () => {
    const s = playing();
    expect(s.puzzle).toBeNull();
    expect(ruleset.isValidAction(s, fill([[0, 0]]))).toBe(false);
    expect(ruleset.explainInvalidAction?.(s, fill([[0, 0]]))).toEqual({ code: "NO_PUZZLE" });

    const next = act(s, { type: "SELECT_PUZZLE", playerId: "P", puzzleId: "plus" });
    expect(next.puzzle).toMatchObject({ id: "plus", rowClues: [[1], [3], [1]] });
    expect(next.grid).toEqual(["...", "...", "..."]);
    expect(JSON.stringify(next)).not.toContain(".#.");
  });

  test("知らない問題は選べない", () => {
    const s = playing();
    const bad: NonogramAction = { type: "SELECT_PUZZLE", playerId: "P", puzzleId: "nope" };
    expect(ruleset.isValidAction(s, bad)).toBe(false);
    expect(ruleset.explainInvalidAction?.(s, bad)).toEqual({ code: "UNKNOWN_PUZZLE" });
    expect(ruleset.isValidAction(s, { ...bad, puzzleId: "random:nope" })).toBe(false);
  });

  test("ヒントどおりに塗ると解けて、解いた問題に入る。部屋は終わらず次の問題を選べる", () => {
    let s = playing({ puzzleId: "plus" });
    s = act(s, fill([[0, 1]]));
    s = act(
      s,
      fill([
        [1, 0],
        [1, 1],
        [1, 2],
      ]),
    );
    expect(s.solved).toBe(false);
    s = act(s, { type: "MARK", playerId: "P", cells: [{ row: 0, col: 0 }], mark: "cross" });
    s = act(s, fill([[2, 1]]));
    expect(s.solved).toBe(true);
    expect(s.cleared).toEqual(["plus"]);
    expect(s.moves).toBe(4);
    expect(ruleset.checkWinCondition(s).isFinished).toBe(false);

    // 解いた盤はもう触れない
    expect(ruleset.isValidAction(s, fill([[2, 2]]))).toBe(false);
    expect(ruleset.explainInvalidAction?.(s, fill([[2, 2]]))).toEqual({ code: "ALREADY_SOLVED" });

    s = act(s, { type: "SELECT_PUZZLE", playerId: "P", puzzleId: "bar" });
    expect(s).toMatchObject({ solved: false, moves: 0, cleared: ["plus"] });
  });

  test("盤の外・何も変わらない MARK は不正。消す・やり直す", () => {
    let s = playing({ puzzleId: "plus" });
    expect(ruleset.isValidAction(s, fill([[3, 0]]))).toBe(false);
    expect(ruleset.explainInvalidAction?.(s, fill([[3, 0]]))).toEqual({ code: "OUT_OF_BOARD" });
    expect(ruleset.isValidAction(s, { type: "RESET", playerId: "P" })).toBe(false);

    s = act(
      s,
      fill([
        [0, 0],
        [0, 1],
      ]),
    );
    expect(ruleset.isValidAction(s, fill([[0, 0]]))).toBe(false);
    s = act(s, { type: "MARK", playerId: "P", cells: [{ row: 0, col: 0 }], mark: "clear" });
    expect(s.grid[0]).toBe(".#.");
    s = act(s, { type: "RESET", playerId: "P" });
    expect(s.grid).toEqual(["...", "...", "..."]);
  });

  test("おまかせ問題は難易度の大きさで作られ、ライン解法で解ける", () => {
    const s = act(playing(), { type: "SELECT_PUZZLE", playerId: "P", puzzleId: "random:tiny" });
    expect(s.puzzle).toMatchObject({ id: "random:tiny", tier: "tiny", width: 3, height: 3 });
    expect(solveByLines(s.puzzle!).solved).toBe(true);
  });

  test("合法手: 問題の選択（おまかせ含む）と、各マスの今と違う印", () => {
    const s = playing({ puzzleId: "plus" });
    const legal = ruleset.getLegalActions(s, "P");
    const selects = legal.filter((a) => a.type === "SELECT_PUZZLE");
    expect(selects.map((a) => a.type === "SELECT_PUZZLE" && a.puzzleId)).toEqual([
      "plus",
      "bar",
      "random:tiny",
    ]);
    // 9 マス × (塗る・×) 。何もしていないマスの「消す」は含まない
    expect(legal.filter((a) => a.type === "MARK")).toHaveLength(18);
    expect(legal.some((a) => a.type === "RESET")).toBe(false);
    for (const a of legal) expect(ruleset.isValidAction(s, a)).toBe(true);
  });
});
