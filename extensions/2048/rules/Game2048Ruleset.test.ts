import { describe, expect, it } from "bun:test";
import {
  Game2048Ruleset,
  slide,
  type Game2048State,
  type Tile,
} from "@engine/ext-2048/rules/Game2048Ruleset";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";

const createTestRng = (seed = 12345) => new MersenneTwisterRNG(seed);
import { UniversalEngine } from "@engine/shared/UniversalEngine";

/** 数字の並び（0 は空き）から盤面を作る。id は 1 から順に振る */
function board(values: number[]): (Tile | null)[] {
  let id = 1;
  return values.map((v) => (v === 0 ? null : { id: id++, value: v }));
}
const values = (cells: (Tile | null)[]) => cells.map((t) => t?.value ?? 0);

function playing(cells: number[], extra: Partial<Game2048State> = {}): Game2048State {
  const size = Math.sqrt(cells.length);
  const state = Game2048Ruleset.getInitialState({ size }, createTestRng());
  return {
    ...state,
    status: "PLAYING",
    players: { 1: "P" },
    activePlayers: ["P"],
    cells: board(cells),
    nextTileId: cells.length + 1,
    ...extra,
  };
}

describe("slide", () => {
  it("同じ数字は合体し、1 回の移動で合体するのは 1 枚につき 1 回まで", () => {
    // prettier-ignore
    const cells = board([
      2, 2, 2, 2,
      4, 4, 8, 0,
      2, 0, 0, 2,
      0, 0, 0, 0,
    ]);
    const r = slide(cells, 4, "LEFT");
    // prettier-ignore
    expect(values(r.cells)).toEqual([
      4, 4, 0, 0,
      8, 8, 0, 0,
      4, 0, 0, 0,
      0, 0, 0, 0,
    ]);
    expect(r.gained).toBe(4 + 4 + 8 + 4);
    expect(r.merged).toHaveLength(4);
    expect(r.changed).toBe(true);
  });

  it("寄せる側から先に合体する（右に寄せると 2,2,2 は 0,2,4）", () => {
    const r = slide(board([2, 2, 2, 0, 0, 0, 0, 0, 0]), 3, "RIGHT");
    expect(values(r.cells).slice(0, 3)).toEqual([0, 2, 4]);
  });

  it("上下にも寄せられる", () => {
    // prettier-ignore
    const cells = board([
      2, 0, 0,
      2, 4, 0,
      4, 4, 0,
    ]);
    // prettier-ignore
    expect(values(slide(cells, 3, "UP").cells)).toEqual([
      4, 8, 0,
      4, 0, 0,
      0, 0, 0,
    ]);
    // prettier-ignore
    expect(values(slide(cells, 3, "DOWN").cells)).toEqual([
      0, 0, 0,
      4, 0, 0,
      4, 8, 0,
    ]);
  });

  it("何も変わらない方向は changed = false", () => {
    const r = slide(board([2, 4, 0, 8, 16, 0, 0, 0, 0]), 3, "LEFT");
    expect(r.changed).toBe(false);
  });
});

describe("Game2048Ruleset", () => {
  it("初期状態は既定 4×4 でタイルが 2 枚", () => {
    const s = Game2048Ruleset.getInitialState({}, createTestRng());
    expect(s.size).toBe(4);
    expect(s.cells.filter(Boolean)).toHaveLength(2);
    for (const t of s.cells) if (t) expect([2, 4]).toContain(t.value);
  });

  it("移動すると得点が入り、新しいタイルが 1 枚出る", () => {
    const s = playing([2, 2, 0, 0, 0, 0, 0, 0, 0]);
    const action = { type: "MOVE", playerId: "P", direction: "LEFT" } as const;
    expect(Game2048Ruleset.isValidAction(s, action)).toBe(true);
    const next = Game2048Ruleset.reduce(s, action, createTestRng());
    expect(next.score).toBe(4);
    expect(next.moves).toBe(1);
    expect(next.cells.filter(Boolean)).toHaveLength(2);
    expect(next.lastMerged).toEqual([1]);
    expect(next.lastSpawned).toBe(10);
  });

  it("動かない方向は合法手にならない", () => {
    const s = playing([2, 4, 0, 8, 16, 0, 0, 0, 0]);
    const dirs = Game2048Ruleset.getLegalActions(s, "P").map((a) =>
      a.type === "MOVE" ? a.direction : a.type,
    );
    expect(dirs).not.toContain("LEFT");
    expect(dirs).toContain("RIGHT");
    expect(
      Game2048Ruleset.isValidAction(s, { type: "MOVE", playerId: "P", direction: "LEFT" }),
    ).toBe(false);
  });

  it("どこにも動かせなくなったら終局（目標に届いていなければ負け）", () => {
    const s = playing([2, 4, 2, 4, 2, 4, 2, 4, 2]);
    expect(Game2048Ruleset.getLegalActions(s, "P")).toEqual([]);
    const result = Game2048Ruleset.checkWinCondition(s);
    expect(result.isFinished).toBe(true);
    expect(result.winnerIds).toEqual([]);
  });

  it("目標の数字を作るとクリア扱いで続けられ、「終える」で勝ちとして終局", () => {
    let s = playing([1024, 1024, 0, 0, 0, 0, 0, 0, 0]);
    s = Game2048Ruleset.reduce(
      s,
      { type: "MOVE", playerId: "P", direction: "LEFT" },
      createTestRng(),
    );
    expect(s.reached).toBe(true);
    expect(Game2048Ruleset.checkWinCondition(s).isFinished).toBe(false);
    const end = { type: "END", playerId: "P" } as const;
    expect(Game2048Ruleset.getLegalActions(s, "P")).toContainEqual(end);
    s = Game2048Ruleset.reduce(s, end, createTestRng());
    const result = Game2048Ruleset.checkWinCondition(s);
    expect(result.isFinished).toBe(true);
    expect(result.winnerIds).toEqual(["P"]);
  });

  it("目標に届くまでは「終える」はできない", () => {
    const s = playing([2, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(Game2048Ruleset.isValidAction(s, { type: "END", playerId: "P" })).toBe(false);
  });

  it("エンジンで着席して開始し、動かせなくなるまで遊べる（同じシードなら同じ結果）", () => {
    const play = () => {
      const engine = new UniversalEngine(Game2048Ruleset, {
        size: 3,
        serverSeed: "s",
        clientSeed: "c",
      });
      engine.dispatch({ type: "JOIN", playerId: "P" });
      engine.dispatch({ type: "START", playerId: "P" });
      expect(engine.getState().status).toBe("PLAYING");
      let steps = 0;
      while (engine.getState().status === "PLAYING" && steps < 2000) {
        const legal = engine.getLegalActions("P");
        const move = legal.find((a) => a.type === "MOVE") ?? legal[0];
        engine.dispatch(move);
        steps++;
      }
      return engine.getState();
    };
    const a = play();
    expect(a.status).toBe("FINISHED");
    expect(a.score).toBeGreaterThan(0);
    expect(play().hash).toBe(a.hash);
  });
});

describe("Game2048Ruleset: 拒否の理由（explainInvalidAction）", () => {
  it("動かない方向・目標に届く前の終了", () => {
    const state = playing([2, 0, 0, 0, 4, 0, 0, 0, 2, 0, 0, 0, 4, 0, 0, 0]);
    const explain = Game2048Ruleset.explainInvalidAction!;
    expect(explain(state, { type: "MOVE", direction: "LEFT" })).toEqual({ code: "CANNOT_MOVE" });
    expect(explain(state, { type: "MOVE", direction: "RIGHT" })).toBeUndefined();
    expect(explain(state, { type: "END" })).toEqual({ code: "NOT_REACHED" });
  });
});
