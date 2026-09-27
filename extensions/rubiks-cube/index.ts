// @engine/ext-rubiks-cube のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { RubiksRuleset } from "@engine/ext-rubiks-cube/rules/RubicCubeRuleset";
import ja from "@engine/ext-rubiks-cube/locales/ja.json";
import en from "@engine/ext-rubiks-cube/locales/en.json";

const rubiksCubeExtension = defineGameExtension({
  type: "rubiks_cube",
  version: "1.0.0",
  name: "Rubik's Cube",
  ruleset: RubiksRuleset,
  minPlayers: 1,
  maxPlayers: 1,
  description: "1人用ルービックキューブ。",
  emoji: "🟥",
  rules: "6つの面の各色を揃える立体パズルです。",
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-rubiks-cube/ui/RubiksCube.vue")),
    messages: { ja: ja.rubiks_cube, en: en.rubiks_cube },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [rubiksCubeExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
