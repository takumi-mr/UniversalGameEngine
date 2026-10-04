// extensions/one-stroke/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / rejections。
// 局面ははじめの 2 面（puzzles/catalog.ts の intro-1 / intro-2）。マスは index（行 × 幅 + 列）。
import type { GameHelp, HelpSceneContext } from "@engine/sdk/ui/GameUI";
import type {
  OneStrokeAction,
  OneStrokeState,
} from "@engine/ext-one-stroke/rules/OneStrokeRuleset";

const draw = (keep: number, cells: number[]): OneStrokeAction => ({ type: "DRAW", keep, cells });

const stage = (stageId: string) => (ctx: HelpSceneContext<OneStrokeState>) =>
  ctx.start({ stageId });

// intro-1（3×3、まんなかが通れない）の解: 0 → 3 → 6 → 7 → 8 → 5 → 2 → 1
const INTRO_1 = [3, 6, 7, 8, 5, 2, 1];

/**
 * intro-2（4×4）で、スタート（左下）から上・右・下・右と引いて 14 まで来た局面。
 * ここで上（10）へ行くと、右下の角（15）に二度と入れなくなる。右（15）へ行けば全部通れる
 */
function cornerTrap(ctx: HelpSceneContext<OneStrokeState>): OneStrokeState {
  const state = ctx.start({ stageId: "intro-2" });
  state.path = [12, 8, 9, 13, 14];
  return state;
}

export const oneStrokeHelp: GameHelp<OneStrokeState, OneStrokeAction> = {
  icons: { tips: "mdi-lightbulb-on-outline" },
  diagrams: {
    start: { setup: stage("intro-1"), hint: draw(1, [3]) },
    corner: { setup: cornerTrap, hint: draw(5, [15]) },
  },
  tutorials: {
    basics: {
      setup: stage("intro-1"),
      steps: [
        { id: "intro" },
        {
          id: "draw",
          // スタートから下へ（なぞって何マス進んでもよい。解の道すじの上なら）
          expect: (a) =>
            a.type === "DRAW" &&
            a.keep === 1 &&
            a.cells.length > 0 &&
            a.cells.every((c, i) => c === INTRO_1[i]),
          // 残りは自動で引く
          reply: (s) =>
            s.path.length - 1 < INTRO_1.length
              ? [draw(s.path.length, INTRO_1.slice(s.path.length - 1))]
              : [],
          hint: draw(1, [3]),
        },
      ],
    },
  },
};
