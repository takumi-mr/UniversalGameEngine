// @engine/ext-logic-circuit のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { LogicCircuitRuleset } from "@engine/ext-logic-circuit/rules/LogicCircuitRuleset";
import { LogicLabRuleset } from "@engine/ext-logic-circuit/rules/LogicLabRuleset";
import ja from "@engine/ext-logic-circuit/locales/ja.json";
import en from "@engine/ext-logic-circuit/locales/en.json";

const logicCircuitExtension = defineGameExtension({
  type: "logic_circuit",
  version: "1.0.0",
  name: "Logic Circuit Sandbox",
  ruleset: LogicCircuitRuleset,
  minPlayers: 1,
  maxPlayers: 1,
  description: "論理回路を自由に組めるサンドボックスモード。",
  emoji: "🔌",
  rules:
    "様々な論理ゲート（AND, OR, NOT等）を配置して、自由に回路を組み立てることができます。デジタル回路の仕組みを学んだり、実験したりするのに最適です。",
  ui: {
    category: "Special",
    board: vueBoard(() => import("@engine/ext-logic-circuit/ui/LogicLab.vue")),
    messages: { ja: ja.logic_circuit, en: en.logic_circuit },
  },
});

const logicLabExtension = defineGameExtension({
  type: "logic_lab",
  version: "1.0.0",
  name: "Logic Lab",
  ruleset: LogicLabRuleset,
  minPlayers: 1,
  maxPlayers: 1,
  description: "論理回路パズル。期待される出力を得るための回路を設計しよう。",
  emoji: "🧠",
  rules:
    "各レベルで提示される「入力」と「期待される出力」のパターン（真理値表）を満たすように回路を設計します。単純なゲートから始まり、徐々に複雑な回路（加算器やCPU等）を目指します。",
  // レベルは盤面の中で選ぶので部屋作成画面には出さない
  createOptions: { levelId: integerOption(1, 100, { hidden: true }) },
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-logic-circuit/ui/LogicLab.vue")),
    messages: { ja: ja.logic_lab, en: en.logic_lab },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [
  logicCircuitExtension as unknown as AnyGameExtension,
  logicLabExtension as unknown as AnyGameExtension,
] satisfies AnyGameExtension[];
