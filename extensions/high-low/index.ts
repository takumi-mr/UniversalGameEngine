// @engine/ext-high-low のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { HighLowRuleset } from "@engine/ext-high-low/rules/HighLowRuleset";
import ja from "@engine/ext-high-low/locales/ja.json";
import en from "@engine/ext-high-low/locales/en.json";
import { HighLowDeterminizer } from "@engine/ext-high-low/ai/HighLowDeterminizer";

const highLowExtension = defineGameExtension({
  type: "high_low",
  version: "1.0.0",
  name: "High-Low Card",
  ruleset: HighLowRuleset,
  minPlayers: 1,
  maxPlayers: 2,
  description: "引いたカードの強さで競うカードゲーム。",
  emoji: "🃏",
  rules: "次に引くカードが現在のカードより「高い」か「低い」かを予想します。",
  // 相手の手札・山札を見ずに探索するための決定化（ホストの mcts / minimax が使う）
  determinizer: new HighLowDeterminizer(),
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-high-low/ui/HighLow.vue")),
    messages: { ja: ja.high_low, en: en.high_low },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [highLowExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
