// extensions/reversi/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / roomRules。
// あなた（HELP_VIEWER_ID）は先手の黒（席 "1"）、相手（cpu1）は白。
import { HELP_VIEWER_ID, type GameHelp } from "@engine/sdk/ui/GameUI";
import {
  ReversiRuleset,
  type ReversiAction,
  type ReversiState,
} from "@engine/ext-reversi/rules/ReversiRuleset";

const BLACK = 1;
const WHITE = -1;

const put = (x: number, y: number): ReversiAction => ({
  type: "PLACE_PIECE",
  x,
  y,
  color: BLACK,
  playerId: HELP_VIEWER_ID,
});
const isPlace = (a: ReversiAction) => a.type === "PLACE_PIECE";

/** 白（cpu1）の応手: 合法手の先頭（毎回同じ手になる） */
const whiteReply = (state: ReversiState): ReversiAction[] => {
  const [move] = ReversiRuleset.getLegalActions(state, "cpu1");
  return move ? [move] : [];
};

/** 石を置いた局面（黒の手番）。stones は [x, y, 色] */
function withStones(state: ReversiState, stones: [number, number, number][]): ReversiState {
  state.board = state.board.map((row) => row.map(() => 0));
  for (const [x, y, c] of stones) state.board[y]![x] = c;
  state.scores = {
    1: stones.filter((s) => s[2] === BLACK).length,
    [-1]: stones.filter((s) => s[2] === WHITE).length,
  };
  state.currentTurn = BLACK;
  state.activePlayers = [HELP_VIEWER_ID];
  return state;
}

export const reversiHelp: GameHelp<ReversiState, ReversiAction> = {
  hints: true,
  icons: { tips: "mdi-lightbulb-on-outline" },
  roomRules: (state) => [{ key: "size", params: { size: state.size } }],
  diagrams: {
    // 初期配置。光っているマスに置くと、下の白を 1 つはさめる
    flip: { setup: (ctx) => ctx.start(), hint: put(3, 2) },
    // 角を取れる局面
    corner: {
      setup: (ctx) =>
        withStones(ctx.start(), [
          [1, 1, WHITE],
          [2, 2, BLACK],
          [3, 3, WHITE],
          [4, 3, BLACK],
          [3, 4, BLACK],
          [4, 4, WHITE],
          [2, 1, WHITE],
        ]),
      hint: put(0, 0),
    },
  },
  tutorials: {
    basics: {
      setup: (ctx) => ctx.start(),
      steps: [
        { id: "intro" },
        { id: "first", expect: isPlace, hint: put(3, 2), reply: whiteReply },
        { id: "second", expect: isPlace, reply: whiteReply },
        { id: "end" },
      ],
    },
  },
};
