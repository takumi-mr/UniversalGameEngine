// @engine/ext-hakoiri-musume のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { HakoiriMusumeRuleset } from "@engine/ext-hakoiri-musume/rules/HakoiriMusumeRuleset";
import ja from "@engine/ext-hakoiri-musume/locales/ja.json";
import en from "@engine/ext-hakoiri-musume/locales/en.json";

const hakoiriMusumeExtension = defineGameExtension({
  type: "hakoiri_musume",
  version: "1.0.0",
  name: "Hakoiri Musume",
  ruleset: HakoiriMusumeRuleset,
  minPlayers: 1,
  maxPlayers: 1,
  description: "古典的なスライディングパズル「箱入り娘」。娘を外に逃がそう。",
  emoji: "👧",
  rules:
    "4x5の盤面で駒をスライドさせ、2x2の「娘」の駒を中央下部の出口まで移動させるパズルゲームです。",
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-hakoiri-musume/ui/HakoiriMusume.vue")),
    messages: { ja: ja.hakoiri_musume, en: en.hakoiri_musume },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [hakoiriMusumeExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
