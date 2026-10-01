// extensions/mancala/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / rejections。
// あなた（HELP_VIEWER_ID）は下側の P1（席 "1"）。ポケットは下の段が左から 0〜5、右端が P1 のストア（6）、
// 上の段が右から 7〜12、左端が P2 のストア（13）。石は反時計回りにまく。
import { HELP_VIEWER_ID, type GameHelp } from "@engine/sdk/ui/GameUI";
import type { MancalaAction, MancalaState } from "@engine/ext-mancala/rules/MancalaRuleset";

const sow = (pitIndex: number): MancalaAction => ({
  type: "SOW",
  pitIndex,
  playerId: HELP_VIEWER_ID,
});
const isSow = (pitIndex: number) => (a: MancalaAction) =>
  a.type === "SOW" && a.pitIndex === pitIndex;

/**
 * 右端のポケット（1 個）でストアにぴったり入り、左端のポケット（2 個）で空のポケットに止まって
 * 向かいの 5 個を横取りできる局面
 */
function lesson(state: MancalaState): MancalaState {
  state.board = [2, 1, 0, 3, 2, 1, 0, 3, 2, 4, 5, 2, 3, 0];
  state.scores = { 1: 0, "-1": 0 };
  state.turn = 1;
  state.message = "";
  return state;
}

export const mancalaHelp: GameHelp<MancalaState, MancalaAction> = {
  hints: true,
  icons: { tips: "mdi-lightbulb-on-outline" },
  diagrams: {
    // はじめの形で、左から 3 番目（4 個）をまくとストアにぴったり入る
    extra: { setup: (ctx) => ctx.start(), hint: sow(2) },
    capture: { setup: (ctx) => lesson(ctx.start()), hint: sow(0) },
  },
  tutorials: {
    basics: {
      setup: (ctx) => lesson(ctx.start()),
      steps: [
        { id: "intro" },
        { id: "extra", expect: isSow(5), hint: sow(5) },
        { id: "capture", expect: isSow(0), hint: sow(0) },
      ],
    },
  },
};
