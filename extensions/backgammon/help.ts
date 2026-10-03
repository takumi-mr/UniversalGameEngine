// extensions/backgammon/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / rejections。
// あなた（HELP_VIEWER_ID）は白（席 "1"）。盤の index i は白から見たポイント番号 i + 1。
// 白は index の減る向き（24 → 1）に進み、ホームは index 0〜5（ポイント 1〜6）。
import { HELP_VIEWER_ID, type GameHelp } from "@engine/sdk/ui/GameUI";
import {
  BAR,
  CHECKERS,
  WHITE,
  initialPoints,
  type BackgammonAction,
  type BackgammonState,
} from "@engine/ext-backgammon/rules/BackgammonRuleset";

const move = (from: number | typeof BAR, die: number): BackgammonAction => ({
  type: "MOVE",
  from,
  die,
  playerId: HELP_VIEWER_ID,
});
const isMove = (from: number | typeof BAR, die: number) => (a: BackgammonAction) =>
  a.type === "MOVE" && a.from === from && a.die === die;

/** 盤（無ければはじめの形）とダイスを置き、白（あなた）が動かす番にする。盤とバーに無い駒はベアオフ済み */
function scene(
  state: BackgammonState,
  dice: number[],
  layout?: Record<number, number>,
  bar: [number, number] = [0, 0],
): BackgammonState {
  if (layout) {
    state.points = new Array<number>(24).fill(0);
    for (const [i, n] of Object.entries(layout)) state.points[Number(i)] = n;
  } else {
    state.points = initialPoints();
  }
  state.bar = { 1: bar[0], "-1": bar[1] };
  const onBoard = (side: 1 | -1) =>
    state.points.reduce((sum, v) => sum + (v * side > 0 ? Math.abs(v) : 0), 0);
  state.off = {
    1: CHECKERS - onBoard(1) - bar[0],
    "-1": CHECKERS - onBoard(-1) - bar[1],
  };
  state.turn = WHITE;
  state.phase = "MOVE";
  state.dice = dice.slice();
  state.remaining = dice.slice();
  state.diceBy = WHITE;
  state.openingRoll = undefined;
  state.blocked = undefined;
  state.message = "";
  state.activePlayers = [HELP_VIEWER_ID];
  return state;
}

/** はじめの形から黒の駒を 1 つ（13 → 10 のポイント）に離して置いた局面。3 で打てる */
const BLOT: Record<number, number> = {
  23: 2,
  12: 5,
  7: 3,
  5: 5,
  0: -2,
  11: -4,
  9: -1,
  16: -3,
  18: -5,
};

/** 白の駒が全部ホームにある局面（ベアオフ） */
const BEAR_OFF: Record<number, number> = { 5: 2, 3: 3, 1: 2, 0: 1, 14: -6, 20: -9 };

/** 白の駒が 1 つバーにある局面。黒のホームの 19・20 のポイント（index 18・19）はふさがれている */
const ON_BAR: Record<number, number> = {
  12: 5,
  7: 3,
  5: 5,
  0: -2,
  11: -5,
  18: -4,
  19: -4,
};

/** 振る前（ダブルを申し込める）にする */
function beforeRoll(state: BackgammonState): BackgammonState {
  state.phase = "ROLL";
  state.dice = [];
  state.remaining = [];
  state.diceBy = null;
  return state;
}

export const backgammonHelp: GameHelp<BackgammonState, BackgammonAction> = {
  hints: true,
  icons: { tips: "mdi-lightbulb-on-outline", cube: "mdi-cube-outline" },
  roomRules: (state) => [{ key: state.cubeEnabled ? "cube_on" : "cube_off" }],
  diagrams: {
    hit: { setup: (ctx) => scene(ctx.start(), [3, 2], BLOT), hint: move(12, 3) },
    bar: { setup: (ctx) => scene(ctx.start(), [5, 2], ON_BAR, [1, 0]), hint: move(BAR, 2) },
    bearoff: { setup: (ctx) => scene(ctx.start(), [6, 4], BEAR_OFF), hint: move(5, 6) },
    // ベアオフの競争で大きくリードしている: 振る前にダブルを申し込む
    cube: {
      setup: (ctx) => beforeRoll(scene(ctx.start(), [], BEAR_OFF)),
      hint: { type: "DOUBLE", playerId: HELP_VIEWER_ID },
    },
  },
  tutorials: {
    basics: {
      setup: (ctx) => scene(ctx.start(), [3, 1]),
      steps: [
        { id: "intro" },
        { id: "first", expect: isMove(7, 3), hint: move(7, 3) },
        { id: "second", expect: isMove(5, 1), hint: move(5, 1) },
      ],
    },
  },
};
