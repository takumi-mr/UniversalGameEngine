// @engine/ext-mahjong のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { booleanOptionWith, oneOfOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { MahjongMatchRuleset } from "@engine/ext-mahjong/rules/MahjongMatchRuleset";
import { MahjongRuleset } from "@engine/ext-mahjong/rules/MahjongRuleset";
import ja from "@engine/ext-mahjong/locales/ja.json";
import en from "@engine/ext-mahjong/locales/en.json";

const mahjongExtension = defineGameExtension({
  type: "mahjong",
  version: "1.0.0",
  name: "Mahjong",
  ruleset: MahjongRuleset,
  minPlayers: 4,
  maxPlayers: 4,
  description: "4人麻雀。役・符・点数計算対応。",
  emoji: "🀄",
  rules: "4つの面子（メンツ）と1つの雀頭（ジャントウ）を揃えて和了（あがり）を目指します。",
  createOptions: { akaDora: booleanOptionWith({ default: true }) },
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-mahjong/ui/Mahjong.vue")),
    sound: () => import("@engine/ext-mahjong/ui/sound/mahjong"),
    messages: { ja: ja.mahjong, en: en.mahjong },
    help: { roomRules: (state) => [{ key: state.akaDora ? "aka_on" : "aka_off" }] },
  },
});

const mahjongMatchExtension = defineGameExtension({
  type: "mahjong_match",
  version: "1.0.0",
  name: "Riichi Mahjong Match",
  ruleset: MahjongMatchRuleset,
  minPlayers: 4,
  maxPlayers: 4,
  description: "東風戦・半荘戦に対応したリーチ麻雀の対局。",
  emoji: "🀄",
  rules: "局を順番に進め、親・本場・連荘と最終順位を管理します。",
  createOptions: {
    mode: oneOfOption(["TONPU", "HANCHAN"], { default: "HANCHAN" }),
    akaDora: booleanOptionWith({ default: true }),
  },
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-mahjong/ui/MahjongMatch.vue")),
    sound: () => import("@engine/ext-mahjong/ui/sound/mahjongMatch"),
    messages: { ja: ja.mahjong_match, en: en.mahjong_match },
    help: { roomRules: (state) => [{ key: state.mode === "TONPU" ? "tonpu" : "hanchan" }] },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [
  mahjongExtension as unknown as AnyGameExtension,
  mahjongMatchExtension as unknown as AnyGameExtension,
] satisfies AnyGameExtension[];
