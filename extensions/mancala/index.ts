// @engine/ext-mancala のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { MancalaRuleset } from "@engine/ext-mancala/rules/MancalaRuleset";
import { mancalaHelp } from "@engine/ext-mancala/help";
import ja from "@engine/ext-mancala/locales/ja.json";
import en from "@engine/ext-mancala/locales/en.json";

const mancalaExtension = defineGameExtension({
  type: "mancala",
  version: "1.0.0",
  name: "Mancala",
  ruleset: MancalaRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "最古のボードゲームの一つ。石をまいて自分のストアに集めよう。",
  emoji: "🏺",
  rules:
    "自分の陣地の穴から石を選んで、時計回りに一つずつ置いていきます。最後に自分のストアに多くの石がある人の勝ちです。",
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-mancala/ui/Mancala.vue")),
    messages: { ja: ja.mancala, en: en.mancala },
    help: mancalaHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [mancalaExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
