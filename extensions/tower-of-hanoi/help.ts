// extensions/tower-of-hanoi/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / tutorials / roomRules / rejections。
// 杭は左から 0・1・2。円盤の数字が大きいほど大きい円盤。
import type { GameHelp, HelpRoomRule } from "@engine/sdk/ui/GameUI";
import type {
  TowerOfHanoiAction,
  TowerOfHanoiState,
} from "@engine/ext-tower-of-hanoi/rules/TowerOfHanoiRuleset";

const move = (from: number, to: number): TowerOfHanoiAction => ({ type: "MOVE", from, to });
const isMove = (from: number, to: number) => (a: TowerOfHanoiAction) =>
  a.type === "MOVE" && a.from === from && a.to === to;

export const towerOfHanoiHelp: GameHelp<TowerOfHanoiState, TowerOfHanoiAction> = {
  icons: { tips: "mdi-lightbulb-on-outline" },
  roomRules: (state): HelpRoomRule[] => [
    { key: "disks", params: { disks: state.diskCount, min: 2 ** state.diskCount - 1 } },
  ],
  diagrams: {
    // 3 枚のはじめの一手（枚数が奇数なら、いちばん小さい円盤をゴールの杭へ）
    first: { setup: (ctx) => ctx.start({ diskCount: 3 }), hint: move(0, 2) },
    // 上の 2 枚をよけ終えたところ。いちばん大きい円盤をゴールへ
    middle: {
      setup: (ctx) => ({ ...ctx.start({ diskCount: 3 }), towers: [[3], [2, 1], []], moves: 3 }),
      hint: move(0, 2),
    },
  },
  tutorials: {
    two: {
      setup: (ctx) => ctx.start({ diskCount: 2 }),
      steps: [
        { id: "intro" },
        { id: "small", expect: isMove(0, 1), hint: move(0, 1) },
        { id: "big", expect: isMove(0, 2), hint: move(0, 2) },
        { id: "finish", expect: isMove(1, 2), hint: move(1, 2) },
      ],
    },
  },
};
