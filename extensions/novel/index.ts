// @engine/ext-novel のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { NovelRuleset } from "@engine/ext-novel/rules/NovelRuleset";

const novelExtension = defineGameExtension({
  type: "novel",
  version: "1.0.0",
  name: "Novel Game",
  ruleset: NovelRuleset,
  minPlayers: 1,
  maxPlayers: 1,
  description: "選択肢で物語が分岐するノベルゲーム。",
  emoji: "📖",
  rules: "テキストを読み進め、途中で現れる選択肢によって物語の結末が変化します。",
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [novelExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
