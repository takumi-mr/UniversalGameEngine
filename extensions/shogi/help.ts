// extensions/shogi/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / rejections。
// あなた（HELP_VIEWER_ID）は先手（席 "1"、盤の下側）。盤の index = y * 9 + x（x = 0 が先手から見て左の 9 筋、
// y = 0 が後手側の一段目）。駒: 1 歩 2 香 3 桂 4 銀 5 金 6 角 7 飛 8 玉。正が先手、負が後手。
import { HELP_VIEWER_ID, type GameHelp, type HelpSceneContext } from "@engine/sdk/ui/GameUI";
import {
  isInCheck,
  positionKey,
  type ShogiAction,
  type ShogiState,
} from "@engine/ext-shogi/rules/ShogiRuleset";

const I = (x: number, y: number) => y * 9 + x;
const FU = 1;
const GI = 4;
const KI = 5;
const OU = 8;

/** 駒を並べた先手番の局面 */
function position(
  ctx: HelpSceneContext<ShogiState>,
  pieces: Record<number, number>,
  hand: Record<number, number> = {},
): ShogiState {
  const state = ctx.start();
  state.board = new Array(81).fill(0);
  for (const [i, v] of Object.entries(pieces)) state.board[Number(i)] = v;
  state.hands = { 1: hand, "-1": {} };
  state.turn = 1;
  state.activePlayers = [HELP_VIEWER_ID];
  state.positionHistory = [{ key: positionKey(state), check: isInCheck(state.board, 1) }];
  return state;
}

const move = (from: number, to: number, promote = false): ShogiAction => ({
  type: "MOVE",
  from,
  to,
  promote,
  playerId: HELP_VIEWER_ID,
});

/** 頭金で詰む形: 5 三の歩に支えられた金を 5 二へ */
const atamaKin = (ctx: HelpSceneContext<ShogiState>) =>
  position(ctx, { [I(4, 0)]: -OU, [I(3, 2)]: KI, [I(4, 2)]: FU, [I(4, 8)]: OU });

export const shogiHelp: GameHelp<ShogiState, ShogiAction> = {
  icons: { fouls: "mdi-alert-octagon-outline" },
  diagrams: {
    // 銀が敵陣（上の 3 段）に入るときに成れる
    promotion: {
      setup: (ctx) => position(ctx, { [I(4, 3)]: GI, [I(0, 0)]: -OU, [I(8, 8)]: OU }),
      hint: move(I(4, 3), I(4, 2), true),
    },
    // 持ち駒の歩は、歩のない筋にだけ打てる（5 筋には歩があるので二歩）
    nifu: {
      setup: (ctx) => position(ctx, { [I(4, 6)]: FU, [I(0, 0)]: -OU, [I(8, 8)]: OU }, { [FU]: 1 }),
      hint: { type: "DROP", piece: FU, to: I(3, 4), playerId: HELP_VIEWER_ID },
    },
    mate: { setup: atamaKin, hint: move(I(3, 2), I(4, 1)) },
  },
  tutorials: {
    mate: {
      setup: atamaKin,
      steps: [
        { id: "intro" },
        {
          id: "move",
          expect: (a) => a.type === "MOVE" && a.from === I(3, 2) && a.to === I(4, 1),
          hint: move(I(3, 2), I(4, 1)),
        },
      ],
    },
  },
};
