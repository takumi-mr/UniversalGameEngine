// @engine/ext-equilibrium のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { EquilibriumRuleset } from "@engine/ext-equilibrium/rules/EquilibriumRuleset";
import ja from "@engine/ext-equilibrium/locales/ja.json";
import en from "@engine/ext-equilibrium/locales/en.json";

const equilibriumExtension = defineGameExtension({
  type: "equilibrium",
  version: "1.0.0",
  name: "Equilibrium",
  ruleset: EquilibriumRuleset,
  minPlayers: 3,
  maxPlayers: 6,
  description: "AIが考案した、魂を削り合う究極の心理戦ボードゲーム。",
  emoji: "⚖️",
  rules: "AIによって設計された戦略的なボードゲーム。相手の心理を読み、均衡を崩します。",
  ui: {
    category: "Special",
    board: vueBoard(() => import("@engine/ext-equilibrium/ui/Equilibrium.vue")),
    messages: { ja: ja.equilibrium, en: en.equilibrium },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [equilibriumExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
