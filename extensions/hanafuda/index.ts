// @engine/ext-hanafuda のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { HanafudaRuleset } from "@engine/ext-hanafuda/rules/HanafudaRuleset";
import ja from "@engine/ext-hanafuda/locales/ja.json";
import en from "@engine/ext-hanafuda/locales/en.json";

const hanafudaExtension = defineGameExtension({
  type: "hanafuda",
  version: "2.0.0",
  name: "Hanafuda",
  ruleset: HanafudaRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "花札（こいこい）。季節の花を合わせよう。",
  emoji: "🎴",
  rules:
    "場札と手札の同じ月の札を合わせ、役を作ります。役ができたら「こいこい」でさらに高みを目指すか、「勝負」で終わらせるかを選びます。",
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-hanafuda/ui/Hanafuda.vue")),
    messages: { ja: ja.hanafuda, en: en.hanafuda },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [hanafudaExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
