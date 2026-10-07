// @engine/ext-reversi のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { Reversi3DRuleset } from "@engine/ext-reversi/rules/Reversi3DRuleset";
import { ReversiRuleset } from "@engine/ext-reversi/rules/ReversiRuleset";
import { ReversiTensorAdapter } from "@engine/ext-reversi/ai/ReversiTensorAdapter";
import { reversiHelp } from "@engine/ext-reversi/help";
import { DEFAULT_SIZE, MIN_SIZE, MAX_SIZE } from "@engine/ext-reversi/rules/ReversiRuleset";
import ja from "@engine/ext-reversi/locales/ja.json";
import en from "@engine/ext-reversi/locales/en.json";

const reversiExtension = defineGameExtension({
  type: "reversi",
  version: "1.0.0",
  name: "Reversi",
  ruleset: ReversiRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "古典的なリバーシ。ウォールナットの枠とフェルトの盤で、立体の盤を好きな角度から。",
  emoji: "⚫",
  rules: "相手の石を挟んで自分の色に変える、伝統的なボードゲームです。最後に石が多いほうが勝ち。",
  tensorAdapter: ReversiTensorAdapter,
  // 盤のサイズは偶数だけ
  createOptions: { size: integerOption(MIN_SIZE, MAX_SIZE, { default: DEFAULT_SIZE, step: 2 }) },
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-reversi/ui/Reversi.vue")),
    sound: () => import("@engine/ext-reversi/ui/sound/reversi"),
    messages: { ja: ja.reversi, en: en.reversi },
    help: reversiHelp,
  },
});

const reversi3dExtension = defineGameExtension({
  type: "reversi_3d",
  version: "1.0.0",
  name: "3D Reversi",
  ruleset: Reversi3DRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "3D立体リバーシ。26方向に挟める！",
  emoji: "🟦",
  rules:
    "石を置いて、上下左右、斜めに加えて、高さ（Z軸）方向も含む26方向に相手の石を挟んで自分の色に変えます。",
  createOptions: { size: integerOption(2, 8, { default: 4, step: 2 }) },
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-reversi/ui/Reversi3D.vue")),
    sound: () => import("@engine/ext-reversi/ui/sound/reversi3d"),
    messages: { ja: ja.reversi_3d, en: en.reversi_3d },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [
  reversiExtension as unknown as AnyGameExtension,
  reversi3dExtension as unknown as AnyGameExtension,
] satisfies AnyGameExtension[];
