// @engine/ext-tower-of-hanoi のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { TowerOfHanoiRuleset } from "@engine/ext-tower-of-hanoi/rules/TowerOfHanoiRuleset";
import { towerOfHanoiHelp } from "@engine/ext-tower-of-hanoi/help";
import ja from "@engine/ext-tower-of-hanoi/locales/ja.json";
import en from "@engine/ext-tower-of-hanoi/locales/en.json";

const towerOfHanoiExtension = defineGameExtension({
  type: "tower_of_hanoi",
  version: "1.0.0",
  name: "Tower of Hanoi",
  ruleset: TowerOfHanoiRuleset,
  minPlayers: 1,
  maxPlayers: 1,
  description: "ハノイの塔。全ての円盤を別の杭に移動させよう。",
  emoji: "🗼",
  rules:
    "3本の杭があり、最初は1本の杭に全ての円盤が小さい順に積まれています。一度に1枚しか動かせず、大きな円盤を小さな円盤の上に置くことはできません。全ての円盤を別の杭に移動させればクリアです。",
  createOptions: { diskCount: integerOption(1, 12, { default: 3 }) },
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-tower-of-hanoi/ui/TowerOfHanoi.vue")),
    messages: { ja: ja.tower_of_hanoi, en: en.tower_of_hanoi },
    help: towerOfHanoiHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [towerOfHanoiExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
