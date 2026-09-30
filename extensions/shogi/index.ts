// @engine/ext-shogi のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { ShogiRuleset } from "@engine/ext-shogi/rules/ShogiRuleset";
import { ShogiTensorAdapter } from "@engine/ext-shogi/ai/ShogiTensorAdapter";
import ja from "@engine/ext-shogi/locales/ja.json";
import en from "@engine/ext-shogi/locales/en.json";

const shogiExtension = defineGameExtension({
  type: "shogi",
  version: "1.0.0",
  name: "Shogi",
  ruleset: ShogiRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "古典的な将棋。",
  emoji: "☖",
  rules: "取った駒を自駒として使えるのが特徴です。相手の玉将を詰ませれば勝利。",
  tensorAdapter: ShogiTensorAdapter,
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-shogi/ui/Shogi.vue")),
    messages: { ja: ja.shogi, en: en.shogi },
    help: { icons: { fouls: "mdi-alert-octagon-outline" } },
  },
});

const shogi3dExtension = defineGameExtension({
  type: "shogi_3d",
  version: "1.0.0",
  name: "Shogi 3D",
  ruleset: ShogiRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "3D将棋。",
  emoji: "☖",
  rules:
    "自分の駒を動かして相手の玉将を詰ませます。相手から取った駒を自分の持ち駒として使うことができます。",
  tensorAdapter: ShogiTensorAdapter,
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-shogi/ui/Shogi3D.vue")),
    messages: { ja: ja.shogi_3d, en: en.shogi_3d },
    help: { icons: { fouls: "mdi-alert-octagon-outline" } },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [
  shogiExtension as unknown as AnyGameExtension,
  shogi3dExtension as unknown as AnyGameExtension,
] satisfies AnyGameExtension[];
