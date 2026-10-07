// @engine/ext-backgammon のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { booleanOptionWith } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { BackgammonRuleset } from "@engine/ext-backgammon/rules/BackgammonRuleset";
import { backgammonHelp } from "@engine/ext-backgammon/help";
import ja from "@engine/ext-backgammon/locales/ja.json";
import en from "@engine/ext-backgammon/locales/en.json";

const backgammonExtension = defineGameExtension({
  type: "backgammon",
  version: "1.0.0",
  name: "Backgammon",
  ruleset: BackgammonRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "5000年の歴史をもつ、ダイスと戦略のすごろく。15個の駒を先にゴールさせよう。",
  emoji: "🎲",
  // ダブリングキューブを使うか（既定は使う）
  createOptions: { doublingCube: booleanOptionWith({ default: true }) },
  rules:
    "2つのダイスを振り、出た目の数だけ自分の駒を進めます。駒を全部自分のホームに集めてから盤の外へ出し、先に15個を出しきった人の勝ちです。",
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-backgammon/ui/Backgammon.vue")),
    messages: { ja: ja.backgammon, en: en.backgammon },
    help: backgammonHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [backgammonExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
