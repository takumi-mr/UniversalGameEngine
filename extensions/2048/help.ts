// extensions/2048/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / tutorials / roomRules / rejections。
// 盤面は 4×4（行優先。0 は空きマス）。
import type { GameHelp, HelpRoomRule } from "@engine/sdk/ui/GameUI";
import type {
  Direction,
  Game2048Action,
  Game2048State,
} from "@engine/ext-2048/rules/Game2048Ruleset";

/** 開始した盤面のタイルを values に置き換える */
function withTiles(state: Game2048State, values: number[]): Game2048State {
  state.cells = values.map((value, i) => (value ? { id: i + 1, value } : null));
  state.nextTileId = values.length + 1;
  state.lastMerged = [];
  state.lastSpawned = null;
  return state;
}

const isMove = (direction: Direction) => (a: Game2048Action) =>
  a.type === "MOVE" && a.direction === direction;

export const game2048Help: GameHelp<Game2048State, Game2048Action> = {
  icons: { tips: "mdi-lightbulb-on-outline" },
  roomRules: (state): HelpRoomRule[] => [
    { key: "size", params: { size: state.size } },
    { key: "target", params: { target: state.target } },
  ],
  diagrams: {
    // 左に寄せると 2 と 2・4 と 4 がそれぞれ合体する
    merge: {
      setup: (ctx) => withTiles(ctx.start(), [2, 2, 4, 4, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0]),
    },
    // 大きい数字を角に集めた形
    corner: {
      setup: (ctx) =>
        withTiles(ctx.start(), [256, 128, 64, 32, 8, 16, 8, 4, 2, 4, 2, 0, 0, 2, 0, 0]),
    },
  },
  tutorials: {
    basics: {
      setup: (ctx) => withTiles(ctx.start(), [2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 4, 0]),
      steps: [
        { id: "intro" },
        { id: "left", expect: isMove("LEFT") },
        { id: "down", expect: isMove("DOWN") },
        { id: "free", expect: (a) => a.type === "MOVE" },
      ],
    },
  },
};
