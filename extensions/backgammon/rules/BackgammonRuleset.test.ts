// extensions/backgammon/rules/BackgammonRuleset.test.ts
//
// 盤: index 0〜23。白（席 "1"）は 23 → 0 へ進みホームは 0〜5、黒（席 "-1"）は 0 → 23 へ進みホームは 18〜23。
import { describe, expect, test } from "bun:test";
import type { IGameRNG } from "@engine/sdk";
import {
  BackgammonRuleset,
  BAR,
  MAX_CUBE,
  actingSide,
  BLACK,
  CHECKERS,
  WHITE,
  legalMoves,
  pipCount,
  type BackgammonAction,
  type BackgammonState,
  type Side,
} from "@engine/ext-backgammon/rules/BackgammonRuleset";
import { UniversalEngine } from "@engine/shared/UniversalEngine";

const W = "white";
const B = "black";

/** 決まった目を順に返す RNG */
function dice(...values: number[]): IGameRNG {
  const queue = [...values];
  return {
    nextFloat: () => 0,
    nextInt: () => {
      const v = queue.shift();
      if (v === undefined) throw new Error("no more dice");
      return v;
    },
  };
}

/** 駒の配置（index → 駒数。正 = 白、負 = 黒）から、side が remaining の目で動かす局面を作る */
function position(
  layout: Record<number, number>,
  opts: { turn?: Side; remaining?: number[]; bar?: [number, number]; off?: [number, number] } = {},
): BackgammonState {
  const state = BackgammonRuleset.getInitialState();
  state.points = new Array<number>(24).fill(0);
  for (const [i, n] of Object.entries(layout)) state.points[Number(i)] = n;
  state.bar = { 1: opts.bar?.[0] ?? 0, "-1": opts.bar?.[1] ?? 0 };
  const onBoard = (side: Side) =>
    state.points.reduce((sum, v) => sum + (v * side > 0 ? Math.abs(v) : 0), 0);
  // 指定が無ければ盤とバーに無い駒はベアオフ済みとする（15 個にそろえる）
  state.off = {
    1: opts.off?.[0] ?? CHECKERS - onBoard(WHITE) - state.bar[WHITE],
    "-1": opts.off?.[1] ?? CHECKERS - onBoard(BLACK) - state.bar[BLACK],
  };
  state.turn = opts.turn ?? WHITE;
  state.status = "PLAYING";
  state.players = { 1: W, "-1": B };
  state.activePlayers = [state.turn === WHITE ? W : B];
  state.phase = opts.remaining ? "MOVE" : "ROLL";
  state.remaining = opts.remaining ?? [];
  state.dice = state.remaining.slice();
  state.diceBy = state.turn;
  return state;
}

const move = (from: number | typeof BAR, die: number, playerId = W): BackgammonAction => ({
  type: "MOVE",
  from,
  die,
  playerId,
});

function play(state: BackgammonState, action: BackgammonAction, rng?: IGameRNG) {
  expect(BackgammonRuleset.isValidAction(state, action)).toBe(true);
  return BackgammonRuleset.reduce(state, action, rng);
}

const sortMoves = (moves: { from: number | string; die: number }[]) =>
  moves.map((m) => `${m.from}/${m.die}`).sort();

describe("開始", () => {
  test("初期配置は 15 個ずつで、ピップカウントは 167", () => {
    const s = BackgammonRuleset.getInitialState();
    expect(s.points.filter((v) => v > 0).reduce((a, b) => a + b, 0)).toBe(15);
    expect(s.points.filter((v) => v < 0).reduce((a, b) => a - b, 0)).toBe(15);
    expect(pipCount(s, WHITE)).toBe(167);
    expect(pipCount(s, BLACK)).toBe(167);
  });

  test("START: 振り分けで大きい目の側が先手になり、その 2 つの目で動く（同じ目は振り直し）", () => {
    const s = BackgammonRuleset.getInitialState();
    s.players = { 1: W, "-1": B };
    const started = play(s, { type: "START", playerId: W }, dice(3, 3, 2, 5));
    expect(started.status).toBe("PLAYING");
    expect(started.turn).toBe(BLACK);
    expect(started.phase).toBe("MOVE");
    expect(started.remaining).toEqual([2, 5]);
    expect(started.openingRoll).toEqual({ 1: 2, "-1": 5 });
    expect(started.activePlayers).toEqual([B]);
  });

  test("START は 2 人そろうまで受け付けない", () => {
    const s = BackgammonRuleset.getInitialState();
    s.players = { 1: W, "-1": null };
    expect(BackgammonRuleset.isValidAction(s, { type: "START", playerId: W })).toBe(false);
  });

  test("エンジン経由で開始すると手番の側に合法手がある", () => {
    const engine = new UniversalEngine<BackgammonState, BackgammonAction>(BackgammonRuleset, {
      clientSeed: "bg",
      serverSeed: "bg",
    });
    engine.dispatch({ type: "JOIN", playerId: W });
    engine.dispatch({ type: "JOIN", playerId: B });
    engine.dispatch({ type: "START", playerId: W });
    const state = engine.getState();
    const mover = state.turn === WHITE ? W : B;
    expect(state.status).toBe("PLAYING");
    expect(BackgammonRuleset.getLegalActions(state, mover).length).toBeGreaterThan(0);
  });
});

describe("ダイス", () => {
  test("ROLL で 2 つの目、ゾロ目なら 4 回動ける", () => {
    const s = position({ 12: 5, 0: -2 });
    const rolled = play(s, { type: "ROLL", playerId: W }, dice(4, 4));
    expect(rolled.dice).toEqual([4, 4, 4, 4]);
    expect(rolled.phase).toBe("MOVE");
    let state = rolled;
    for (let i = 0; i < 4; i++) state = play(state, move(12, 4));
    expect(state.points[8]).toBe(4);
    expect(state.turn).toBe(BLACK);
    expect(state.phase).toBe("ROLL");
  });

  test("相手の手番・振る前の MOVE・振った後の ROLL は受け付けない", () => {
    const s = position({ 12: 5, 0: -2 });
    expect(BackgammonRuleset.isValidAction(s, { type: "ROLL", playerId: B })).toBe(false);
    expect(BackgammonRuleset.isValidAction(s, move(12, 3))).toBe(false);
    const rolled = position({ 12: 5, 0: -2 }, { remaining: [3, 1] });
    expect(BackgammonRuleset.isValidAction(rolled, { type: "ROLL", playerId: W })).toBe(false);
    expect(BackgammonRuleset.isValidAction(rolled, move(12, 5))).toBe(false);
  });

  test("動かせない目なら手番を渡し、blocked に残す", () => {
    // 白はバーに 1 個。黒が白の入るポイント（18〜23）をすべてふさいでいる
    const s = position({ 18: -2, 19: -2, 20: -2, 21: -2, 22: -2, 23: -2, 5: 3 }, { bar: [1, 0] });
    const rolled = play(s, { type: "ROLL", playerId: W }, dice(6, 1));
    expect(rolled.turn).toBe(BLACK);
    expect(rolled.phase).toBe("ROLL");
    expect(rolled.blocked).toBe(WHITE);
    expect(rolled.dice).toEqual([6, 1]);
  });
});

describe("駒の動き", () => {
  test("2 個以上の相手の駒があるポイントには止まれない", () => {
    const s = position({ 12: 1, 9: -2, 1: -13 }, { remaining: [3, 1] });
    expect(sortMoves(legalMoves(s))).toEqual(["12/1"]);
  });

  test("1 個だけの相手の駒は打てる（相手のバーへ）", () => {
    const s = position({ 12: 1, 9: -1, 1: -14 }, { remaining: [3, 1] });
    const next = play(s, move(12, 3));
    expect(next.points[9]).toBe(1);
    expect(next.bar[BLACK]).toBe(1);
  });

  test("バーに駒があるうちは、バーの駒から入れる", () => {
    const s = position({ 12: 2, 1: -15 }, { remaining: [3, 1], bar: [1, 0] });
    expect(sortMoves(legalMoves(s))).toEqual(["bar/1", "bar/3"]);
    const next = play(s, move(BAR, 3));
    expect(next.points[21]).toBe(1);
    expect(next.bar[WHITE]).toBe(0);
    // 入った後は盤上の駒を動かせる
    expect(sortMoves(legalMoves(next))).toEqual(["12/1", "21/1"]);
  });

  test("黒は index の増える向きに進み、バーからは 0〜5 に入る", () => {
    const s = position({ 0: -1, 20: 15 }, { turn: BLACK, remaining: [2, 6], bar: [0, 1] });
    expect(sortMoves(legalMoves(s))).toEqual(["bar/2", "bar/6"]);
    const next = play(s, move(BAR, 6, B));
    expect(next.points[5]).toBe(-1);
  });
});

describe("目を使い切る制約", () => {
  test("2 つとも使える並びがあるなら、2 つ目が使えなくなる手は指せない", () => {
    // 白の駒は 13 と 9。黒が 7 と 3 をふさいでいる。
    // 9 → 4（5）は動けるが、その後の 6 はどの駒でも使えない。13 → 8 → 2 なら 2 つとも使えるので、13 の 5 だけが合法
    const s = position({ 13: 1, 9: 1, 7: -2, 3: -2, 20: -11 }, { remaining: [6, 5] });
    expect(sortMoves(legalMoves(s))).toEqual(["13/5"]);
    expect(BackgammonRuleset.explainInvalidAction?.(s, move(9, 5))?.code).toBe("MUST_USE_DICE");
  });

  test("1 つしか使えないなら大きい目を使う", () => {
    // 白の駒は 10 に 1 個。4 で 6 へ、2 で 8 へ動けるが、どちらの後も残りの目は黒にふさがれる
    const s = position({ 10: 1, 4: -2, 2: -2, 0: -11 }, { remaining: [4, 2] });
    // 4 で 6 へ動いた後の 2 は 4（ふさがれ）、2 で 8 へ動いた後の 4 も 4（ふさがれ）。大きい 4 だけ
    expect(sortMoves(legalMoves(s))).toEqual(["10/4"]);
  });
});

describe("ベアオフと勝敗", () => {
  test("全駒がホームにないとベアオフできない", () => {
    const s = position({ 0: 1, 6: 1, 23: -2 }, { remaining: [1, 6] });
    expect(sortMoves(legalMoves(s))).toEqual(["6/1", "6/6"]);
  });

  test("ちょうどの目か、それより奥に駒が無ければ大きい目でも出せる", () => {
    const s = position({ 2: 1, 1: 1, 23: -2 }, { remaining: [6, 2] });
    // 6: 一番奥（2）なので出せる。2: 2 から 0 へ動くか、1 からちょうど出す
    expect(sortMoves(legalMoves(s))).toEqual(["1/2", "2/2", "2/6"]);
    const s2 = position({ 4: 1, 1: 1, 23: -2 }, { remaining: [3, 1] });
    // 3: 4 から 1 へ。1 からは奥（4）に駒があるので出せない
    expect(sortMoves(legalMoves(s2)).includes("1/3")).toBe(false);
  });

  test("最後の駒を出すと勝ち。相手が 1 個も出していなければギャモン", () => {
    const s = position({ 0: 1, 12: -15 }, { remaining: [1, 3] });
    const next = play(s, move(0, 3));
    expect(next.status).toBe("FINISHED");
    expect(next.winner).toBe(WHITE);
    expect(next.winType).toBe("gammon");
    expect(BackgammonRuleset.checkWinCondition(next).winnerIds).toEqual([W]);
  });

  test("相手の駒が勝った側のホームかバーに残っていればバックギャモン", () => {
    const s = position({ 0: 1, 3: -1, 12: -14 }, { remaining: [1, 3] });
    expect(play(s, move(0, 3)).winType).toBe("backgammon");
  });

  test("相手が 1 個でも出していればシングル", () => {
    const s = position({ 0: 1, 20: -10 }, { remaining: [1, 3] });
    expect(play(s, move(0, 3)).winType).toBe("single");
  });

  test("投了すると相手の勝ち", () => {
    const s = position({ 12: 5, 0: -2 });
    const next = play(s, { type: "RESIGN", playerId: B });
    expect(next.status).toBe("FINISHED");
    expect(BackgammonRuleset.checkWinCondition(next).winnerIds).toEqual([W]);
  });
});

describe("ダブリングキューブ", () => {
  test("振る前ならダブルでき、受けるとキューブが倍になって受けた側の持ち物になる", () => {
    const s = position({ 12: 5, 0: -2 });
    expect(BackgammonRuleset.getLegalActions(s, W).map((a) => a.type)).toEqual(["ROLL", "DOUBLE"]);
    const offered = play(s, { type: "DOUBLE", playerId: W });
    expect(offered.phase).toBe("DOUBLE");
    expect(offered.activePlayers).toEqual([B]);
    // 返事を待つ間、申し込んだ側は何もできない
    expect(BackgammonRuleset.getLegalActions(offered, W)).toEqual([]);
    expect(BackgammonRuleset.getLegalActions(offered, B).map((a) => a.type)).toEqual([
      "TAKE",
      "DROP",
    ]);
    const taken = play(offered, { type: "TAKE", playerId: B });
    expect(taken.cube).toEqual({ value: 2, owner: BLACK });
    expect(taken.phase).toBe("ROLL");
    expect(taken.turn).toBe(WHITE);
    expect(taken.activePlayers).toEqual([W]);
    // キューブは黒の持ち物なので、白はもうダブルできない
    expect(BackgammonRuleset.getLegalActions(taken, W).map((a) => a.type)).toEqual(["ROLL"]);
    expect(
      BackgammonRuleset.explainInvalidAction?.(taken, { type: "DOUBLE", playerId: W })?.code,
    ).toBe("CUBE_NOT_YOURS");
  });

  test("持ち主は次の自分の番に倍返し（リダブル）できる", () => {
    const s = position({ 12: 5, 0: -2 }, { turn: BLACK });
    s.cube = { value: 2, owner: BLACK };
    const offered = play(s, { type: "DOUBLE", playerId: B });
    const taken = play(offered, { type: "TAKE", playerId: W });
    expect(taken.cube).toEqual({ value: 4, owner: WHITE });
  });

  test("断ると、倍にする前の値で申し込んだ側の勝ち", () => {
    const s = position({ 12: 5, 0: -2 });
    s.cube = { value: 2, owner: WHITE };
    const dropped = play(play(s, { type: "DOUBLE", playerId: W }), { type: "DROP", playerId: B });
    expect(dropped.status).toBe("FINISHED");
    expect(dropped.winner).toBe(WHITE);
    expect(dropped.score).toBe(2);
    expect(BackgammonRuleset.checkWinCondition(dropped).winnerIds).toEqual([W]);
  });

  test("得点はキューブの値 × 勝ち方（ギャモンなら 2 倍）", () => {
    const s = position({ 0: 1, 12: -15 }, { remaining: [1, 3] });
    s.cube = { value: 4, owner: BLACK };
    const next = play(s, move(0, 3));
    expect(next.winType).toBe("gammon");
    expect(next.score).toBe(8);
  });

  test("振った後・最大値・キューブを使わない部屋ではダブルできない", () => {
    const rolled = position({ 12: 5, 0: -2 }, { remaining: [3, 1] });
    expect(BackgammonRuleset.isValidAction(rolled, { type: "DOUBLE", playerId: W })).toBe(false);
    expect(
      BackgammonRuleset.explainInvalidAction?.(rolled, { type: "DOUBLE", playerId: W })?.code,
    ).toBe("DOUBLE_BEFORE_ROLL");
    const max = position({ 12: 5, 0: -2 });
    max.cube = { value: MAX_CUBE, owner: WHITE };
    expect(BackgammonRuleset.isValidAction(max, { type: "DOUBLE", playerId: W })).toBe(false);
    const off = position({ 12: 5, 0: -2 });
    off.cubeEnabled = false;
    expect(BackgammonRuleset.getLegalActions(off, W).map((a) => a.type)).toEqual(["ROLL"]);
    expect(BackgammonRuleset.getInitialState({ doublingCube: false }).cubeEnabled).toBe(false);
    expect(BackgammonRuleset.getInitialState().cubeEnabled).toBe(true);
  });

  test("申し込まれていないのに受ける・断るはできない", () => {
    const s = position({ 12: 5, 0: -2 });
    expect(BackgammonRuleset.isValidAction(s, { type: "TAKE", playerId: B })).toBe(false);
    expect(BackgammonRuleset.isValidAction(s, { type: "DROP", playerId: B })).toBe(false);
  });
});

describe("拒否の理由", () => {
  test("ふさがったポイント・バーが先・振る前", () => {
    const s = position({ 12: 1, 9: -2, 1: -13 }, { remaining: [3, 1] });
    expect(BackgammonRuleset.explainInvalidAction?.(s, move(12, 3))?.code).toBe("BLOCKED");
    expect(BackgammonRuleset.explainInvalidAction?.(s, move(12, 5))?.code).toBe("NO_SUCH_DIE");
    const onBar = position({ 12: 1, 1: -15 }, { remaining: [3, 1], bar: [1, 0] });
    expect(BackgammonRuleset.explainInvalidAction?.(onBar, move(12, 3))?.code).toBe("BAR_FIRST");
    const before = position({ 12: 1, 1: -15 });
    expect(BackgammonRuleset.explainInvalidAction?.(before, move(12, 3))?.code).toBe("ROLL_FIRST");
  });
});

test.each([
  ["キューブなし", false],
  ["キューブあり", true],
])("ランダムに最後まで指しても駒の数が保たれ、必ず決着する（%s）", (_label, doublingCube) => {
  for (const seed of ["a", "b", "c"]) {
    const engine = new UniversalEngine<BackgammonState, BackgammonAction>(BackgammonRuleset, {
      clientSeed: seed,
      serverSeed: seed,
      doublingCube,
    });
    engine.dispatch({ type: "JOIN", playerId: W });
    engine.dispatch({ type: "JOIN", playerId: B });
    engine.dispatch({ type: "START", playerId: W });
    let i = 0;
    for (; i < 5000 && engine.getState().status === "PLAYING"; i++) {
      const state = engine.getState();
      const mover = actingSide(state) === WHITE ? W : B;
      const legal = BackgammonRuleset.getLegalActions(state, mover);
      expect(legal.length).toBeGreaterThan(0);
      // 決定論のため、合法手のうち手数で選ぶ
      expect(engine.dispatch(legal[i % legal.length])).toBe(true);
      const s = engine.getState();
      for (const side of [WHITE, BLACK] as const) {
        const onBoard = s.points.reduce((sum, v) => sum + (v * side > 0 ? Math.abs(v) : 0), 0);
        expect(onBoard + s.bar[side] + s.off[side]).toBe(CHECKERS);
      }
    }
    const final = engine.getState();
    expect(final.status).toBe("FINISHED");
    expect(BackgammonRuleset.checkWinCondition(final).winnerIds?.length).toBe(1);
    expect(final.score).toBeGreaterThanOrEqual(final.cube.value);
  }
});
