// extensions/twin-mirror/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / rejections。
// 局面ははじめの 2 面（puzzles/catalog.ts の intro-1 / intro-2）。
import type { GameHelp, HelpSceneContext } from "@engine/sdk/ui/GameUI";
import type { Direction } from "@engine/ext-twin-mirror/rules/board";
import type {
  TwinMirrorAction,
  TwinMirrorState,
} from "@engine/ext-twin-mirror/rules/TwinMirrorRuleset";

const move = (direction: Direction): TwinMirrorAction => ({ type: "MOVE", direction });
const isMove = (direction: Direction) => (a: TwinMirrorAction) =>
  a.type === "MOVE" && a.direction === direction;

const stage = (stageId: string) => (ctx: HelpSceneContext<TwinMirrorState>) =>
  ctx.start({ stageId });

/** intro-1 で、A と B が向かい合って 1 マス空けて並んだ局面（右を押すと同じマスへ進もうとして止まる） */
function facing(ctx: HelpSceneContext<TwinMirrorState>): TwinMirrorState {
  const state = ctx.start({ stageId: "intro-1" });
  state.pos = { a: { row: 2, col: 1 }, b: { row: 2, col: 3 } };
  return state;
}

export const twinMirrorHelp: GameHelp<TwinMirrorState, TwinMirrorAction> = {
  icons: { tips: "mdi-lightbulb-on-outline" },
  diagrams: {
    mirror: { setup: stage("intro-1"), hint: move("left") },
    wall: { setup: stage("intro-2"), hint: move("left") },
    bump: { setup: facing },
  },
  tutorials: {
    basics: {
      setup: stage("intro-2"),
      steps: [
        { id: "intro" },
        { id: "wall", expect: isMove("left"), hint: move("left") },
        {
          id: "down",
          expect: isMove("down"),
          // 残りの 2 回は自動で進める
          reply: () => [move("down"), move("down")],
          hint: move("down"),
        },
      ],
    },
  },
};
