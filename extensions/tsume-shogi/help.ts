// extensions/tsume-shogi/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / rejections。
// 局面は入門の問題（puzzles/intro.ts の intro-1）と、3 手詰のはじめの問題。マスは index（段 × 9 + 列。列 0 が 9 筋）。
import type { GameHelp, HelpSceneContext } from "@engine/sdk/ui/GameUI";
import { KI } from "@engine/ext-tsume-shogi/rules/board";
import { parseUsiMove } from "@engine/ext-tsume-shogi/rules/notation";
import {
  actionOf,
  type TsumeAction,
  type TsumeState,
} from "@engine/ext-tsume-shogi/rules/TsumeShogiRuleset";
import { TSUME_CATALOG } from "@engine/ext-tsume-shogi/puzzles/catalog";

const stage = (stageId: string) => (ctx: HelpSceneContext<TsumeState>) => ctx.start({ stageId });

/** 1 二（1 筋の二段目） */
const SQ_1B = 1 * 9 + 8;
const HEAD_GOLD: TsumeAction = { type: "DROP", piece: KI, to: SQ_1B };

/** 3 手詰のはじめの問題と、その初手 */
const FIRST_MATE3 = TSUME_CATALOG.stages.find((s) => s.tier === "mate3")!;
const FIRST_MATE3_MOVE = actionOf(parseUsiMove(FIRST_MATE3.solution[0]!)!);

export const tsumeShogiHelp: GameHelp<TsumeState, TsumeAction> = {
  icons: { tips: "mdi-lightbulb-on-outline" },
  diagrams: {
    check: { setup: stage(FIRST_MATE3.id), hint: FIRST_MATE3_MOVE },
    headGold: { setup: stage("intro-1"), hint: HEAD_GOLD },
  },
  tutorials: {
    basics: {
      setup: stage("intro-1"),
      steps: [
        { id: "intro" },
        {
          id: "mate",
          expect: (a) => a.type === "DROP" && a.piece === KI && a.to === SQ_1B,
          hint: HEAD_GOLD,
        },
      ],
    },
  },
};
