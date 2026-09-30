// extensions/tictactoe/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials。
// あなた（HELP_VIEWER_ID）は先手の O（席 "1"）、相手（cpu1）は X。
import { HELP_VIEWER_ID, type GameHelp } from "@engine/sdk/ui/GameUI";
import type { TicTacToeAction, TicTacToeState } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";

const O = 1;
const X = -1;
const _ = 0;

const place = (index: number, playerId = HELP_VIEWER_ID): TicTacToeAction => ({
  type: "PLACE",
  index,
  playerId,
});
const isPlace = (index: number) => (a: TicTacToeAction) => a.type === "PLACE" && a.index === index;

/** 開始した局面に盤面を置き、O（あなた）の手番にする */
function withBoard(state: TicTacToeState, board: number[]): TicTacToeState {
  state.board = board;
  state.turn = O;
  state.activePlayers = [HELP_VIEWER_ID];
  return state;
}

export const tictactoeHelp: GameHelp<TicTacToeState, TicTacToeAction> = {
  hints: true,
  icons: { tips: "mdi-lightbulb-on-outline" },
  diagrams: {
    // ななめにあと 1 つ
    line: {
      setup: (ctx) => withBoard(ctx.start(), [O, X, _, X, O, _, _, _, _]),
      hint: place(8),
    },
    // 相手のリーチを止める
    block: {
      setup: (ctx) => withBoard(ctx.start(), [X, X, _, _, O, _, _, _, O]),
      hint: place(2),
    },
  },
  tutorials: {
    basics: {
      setup: (ctx) => ctx.start(),
      steps: [
        { id: "intro" },
        { id: "center", expect: isPlace(4), hint: place(4), reply: () => [place(1, "cpu1")] },
        { id: "corner", expect: isPlace(0), hint: place(0), reply: () => [place(8, "cpu1")] },
        { id: "fork", expect: isPlace(6), hint: place(6), reply: () => [place(2, "cpu1")] },
        { id: "win", expect: isPlace(3), hint: place(3) },
      ],
    },
  },
};
