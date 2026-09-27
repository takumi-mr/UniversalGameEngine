// @engine/ext-texas-holdem のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { TexasHoldemRuleset } from "@engine/ext-texas-holdem/rules/TexasHoldemRuleset";
import ja from "@engine/ext-texas-holdem/locales/ja.json";
import en from "@engine/ext-texas-holdem/locales/en.json";

const texasHoldemExtension = defineGameExtension({
  type: "texas_holdem",
  version: "1.0.0",
  name: "Texas Hold'em",
  ruleset: TexasHoldemRuleset,
  minPlayers: 2,
  maxPlayers: 6,
  description: "テキサスホールデムポーカー。",
  emoji: "🎰",
  rules: "2枚の手札と5枚の共通カードを組み合わせて最強の役を作ります。",
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-texas-holdem/ui/TexasHoldem.vue")),
    messages: { ja: ja.texas_holdem, en: en.texas_holdem },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [texasHoldemExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
