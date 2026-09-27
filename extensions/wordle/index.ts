// @engine/ext-wordle のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { WordleRuleset } from "@engine/ext-wordle/rules/WordleRuleset";
import ja from "@engine/ext-wordle/locales/ja.json";
import en from "@engine/ext-wordle/locales/en.json";

const wordleExtension = defineGameExtension({
  type: "wordle",
  version: "1.0.0",
  name: "Wordle",
  ruleset: WordleRuleset,
  minPlayers: 1,
  maxPlayers: 1,
  description: "5文字の単語を当てるパズルゲーム。",
  emoji: "🟩",
  rules:
    "6回以内に5文字の英単語を当ててください。入力後、文字の位置が合っていれば緑、文字は含まれるが位置が違えば黄色、含まれていなければ灰色で表示されます。",
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-wordle/ui/Wordle.vue")),
    messages: { ja: ja.wordle, en: en.wordle },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [wordleExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
