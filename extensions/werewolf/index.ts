// @engine/ext-werewolf のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { WerewolfRuleset } from "@engine/ext-werewolf/rules/WerewolfRuleset";

const werewolfExtension = defineGameExtension({
  type: "werewolf",
  version: "1.0.0",
  name: "Werewolf",
  ruleset: WerewolfRuleset,
  minPlayers: 5,
  maxPlayers: 15,
  description: "正体隠匿系パーティーゲーム。村人陣営と人狼陣営に分かれて戦う。",
  emoji: "🐺",
  rules:
    "昼は話し合いと投票で怪しい人を処刑。夜は人狼が村人を襲撃。村人陣営は全ての人狼を処刑すれば勝利、人狼陣営は生存人狼数が村人陣営と同数以上になれば勝利。",
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [werewolfExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
