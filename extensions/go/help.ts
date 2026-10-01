// extensions/go/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / roomRules。
// あなた（HELP_VIEWER_ID）は黒（席 "1"、先手）。盤は 9 路、index = y * 9 + x。
import {
  HELP_VIEWER_ID,
  type GameHelp,
  type HelpRoomRule,
  type HelpSceneContext,
} from "@engine/sdk/ui/GameUI";
import type { GoAction, GoState } from "@engine/ext-go/rules/GoRuleset";

const SIZE = 9;
const I = (x: number, y: number) => y * SIZE + x;
const B = 1;
const W = -1;

/** 石を並べた黒番の 9 路の局面 */
function position(ctx: HelpSceneContext<GoState>, stones: [number, number, number][]): GoState {
  const state = ctx.start({ size: SIZE });
  state.board = new Array(SIZE * SIZE).fill(0);
  for (const [x, y, c] of stones) state.board[I(x, y)] = c;
  state.turn = B;
  state.ko = null;
  state.passCount = 0;
  state.history = [state.board.join(",")];
  state.activePlayers = [HELP_VIEWER_ID];
  return state;
}

const place = (x: number, y: number): GoAction => ({
  type: "PLACE",
  index: I(x, y),
  playerId: HELP_VIEWER_ID,
});
const isPlace = (x: number, y: number) => (a: GoAction) =>
  a.type === "PLACE" && a.index === I(x, y);

/** まん中の白 1 子が黒に 3 方を囲まれてアタリ。残りの 1 点に打てば取れる */
const atari = (ctx: HelpSceneContext<GoState>) =>
  position(ctx, [
    [4, 4, W],
    [3, 4, B],
    [5, 4, B],
    [4, 3, B],
    [6, 6, W],
  ]);

/** 辺の白 2 子がアタリ */
const edge = (ctx: HelpSceneContext<GoState>) =>
  position(ctx, [
    [3, 8, W],
    [4, 8, W],
    [2, 8, B],
    [3, 7, B],
    [4, 7, B],
    [6, 2, W],
  ]);

export const goHelp: GameHelp<GoState, GoAction> = {
  icons: { tips: "mdi-lightbulb-on-outline" },
  roomRules: (state): HelpRoomRule[] => [
    { key: "board", params: { size: state.size } },
    { key: "komi", params: { komi: state.komi } },
  ],
  diagrams: {
    atari: { setup: atari, hint: place(4, 5) },
    edge: { setup: edge, hint: place(5, 8) },
  },
  tutorials: {
    capture: {
      setup: atari,
      steps: [{ id: "intro" }, { id: "capture", expect: isPlace(4, 5), hint: place(4, 5) }],
    },
  },
};
