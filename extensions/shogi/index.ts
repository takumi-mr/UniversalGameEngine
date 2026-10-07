// @engine/ext-shogi のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { ShogiRuleset } from "@engine/ext-shogi/rules/ShogiRuleset";
import { ShogiTensorAdapter } from "@engine/ext-shogi/ai/ShogiTensorAdapter";
import { shogiHelp } from "@engine/ext-shogi/help";
import ja from "@engine/ext-shogi/locales/ja.json";
import en from "@engine/ext-shogi/locales/en.json";

const shogiExtension = defineGameExtension({
  type: "shogi",
  version: "1.0.0",
  name: "Shogi",
  ruleset: ShogiRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "古典的な将棋。足付きの榧の盤と柘植の駒で、立体の盤を好きな角度から。",
  emoji: "☖",
  rules: "取った駒を自駒として使えるのが特徴です。相手の玉将を詰ませれば勝利。",
  tensorAdapter: ShogiTensorAdapter,
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-shogi/ui/Shogi.vue")),
    sound: () => import("@engine/ext-shogi/ui/sound/shogi"),
    messages: { ja: ja.shogi, en: en.shogi },
    help: shogiHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [shogiExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
