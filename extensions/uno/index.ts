// @engine/ext-uno のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { UnoRuleset } from "@engine/ext-uno/rules/UnoRuleset";
import ja from "@engine/ext-uno/locales/ja.json";
import en from "@engine/ext-uno/locales/en.json";

const unoExtension = defineGameExtension({
  type: "uno",
  version: "1.0.0",
  name: "UNO",
  ruleset: UnoRuleset,
  minPlayers: 2,
  maxPlayers: 10,
  description: "UNO。",
  emoji: "🃏",
  rules: "同じ色か同じ数字のカードを出していき、最初に手札がなくなった人の勝ちです。",
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-uno/ui/Uno.vue")),
    messages: { ja: ja.uno, en: en.uno },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [unoExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
