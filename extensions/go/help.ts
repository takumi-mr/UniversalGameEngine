// extensions/go/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / roomRules。
// あなた（HELP_VIEWER_ID）は黒（席 "1"、先手）。盤は対局と同じ 19 路、index = y * 19 + x。
import { HELP_VIEWER_ID, type GameHelp, type HelpSceneContext } from "@engine/sdk/ui/GameUI";
import { DEFAULT_SIZE, type GoAction, type GoState } from "@engine/ext-go/rules/GoRuleset";

const SIZE = DEFAULT_SIZE;
const I = (x: number, y: number) => y * SIZE + x;
const B = 1;
const W = -1;

/** 石を並べた黒番の局面 */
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

/** 天元の白 1 子が黒に 3 方を囲まれてアタリ。残りの 1 点に打てば取れる */
const atari = (ctx: HelpSceneContext<GoState>) =>
  position(ctx, [
    [9, 9, W],
    [8, 9, B],
    [10, 9, B],
    [9, 8, B],
    [12, 12, W],
  ]);

/** 下辺の白 2 子がアタリ */
const edge = (ctx: HelpSceneContext<GoState>) =>
  position(ctx, [
    [8, 18, W],
    [9, 18, W],
    [7, 18, B],
    [8, 17, B],
    [9, 17, B],
    [12, 4, W],
  ]);

export const goHelp: GameHelp<GoState, GoAction> = {
  icons: { tips: "mdi-lightbulb-on-outline" },
  roomRules: (state) => [
    { key: "board", params: { size: state.size } },
    { key: "komi", params: { komi: state.komi } },
  ],
  diagrams: {
    atari: { setup: atari, hint: place(9, 10) },
    edge: { setup: edge, hint: place(10, 18) },
  },
  tutorials: {
    capture: {
      setup: atari,
      steps: [{ id: "intro" }, { id: "capture", expect: isPlace(9, 10), hint: place(9, 10) }],
    },
  },
};
