// @engine/ext-othello のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { Othello3DRuleset } from "@engine/ext-othello/rules/Othello3DRuleset";
import { OthelloRuleset } from "@engine/ext-othello/rules/OthelloRuleset";
import { OthelloTensorAdapter } from "@engine/ext-othello/ai/OthelloTensorAdapter";
import { MIN_SIZE, MAX_SIZE } from "@engine/ext-othello/rules/OthelloRuleset";
import ja from "@engine/ext-othello/locales/ja.json";
import en from "@engine/ext-othello/locales/en.json";

const othelloExtension = defineGameExtension({
  type: "othello",
  version: "1.0.0",
  name: "Othello",
  ruleset: OthelloRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "古典的な2Dオセロ（リバーシ）。",
  emoji: "⚫",
  rules: "相手の石を挟んで自分の色に変える、伝統的なボードゲームです。最後に石が多いほうが勝ち。",
  tensorAdapter: OthelloTensorAdapter,
  createOptions: { size: integerOption(MIN_SIZE, MAX_SIZE) },
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-othello/ui/Othello.vue")),
    sound: () => import("@engine/ext-othello/ui/sound/othello"),
    messages: { ja: ja.othello, en: en.othello },
  },
});

const othello3dExtension = defineGameExtension({
  type: "othello_3d",
  version: "1.0.0",
  name: "3D Othello",
  ruleset: Othello3DRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "3D立体オセロ。26方向に挟める！",
  emoji: "🟦",
  rules:
    "石を置いて、上下左右、斜めに加えて、高さ（Z軸）方向も含む26方向に相手の石を挟んで自分の色に変えます。",
  createOptions: { size: integerOption(2, 8) },
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-othello/ui/Othello3D.vue")),
    sound: () => import("@engine/ext-othello/ui/sound/othello3d"),
    messages: { ja: ja.othello_3d, en: en.othello_3d },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [
  othelloExtension as unknown as AnyGameExtension,
  othello3dExtension as unknown as AnyGameExtension,
] satisfies AnyGameExtension[];
