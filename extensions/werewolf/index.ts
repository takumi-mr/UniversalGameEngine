// @engine/ext-werewolf のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import {
  WerewolfRuleset,
  MIN_PLAYERS,
  MAX_PLAYERS,
  DEFAULT_SEATS,
} from "@engine/ext-werewolf/rules/WerewolfRuleset";
import { werewolfHelp } from "@engine/ext-werewolf/help";
import ja from "@engine/ext-werewolf/locales/ja.json";
import en from "@engine/ext-werewolf/locales/en.json";

const werewolfExtension = defineGameExtension({
  type: "werewolf",
  // 2.0.0: 夜は全員が行動する・秘匿情報の包み方・同数の決め方・離脱と時間切れで状態とアクションが変わった
  version: "2.0.0",
  name: "Werewolf",
  ruleset: WerewolfRuleset,
  minPlayers: MIN_PLAYERS,
  maxPlayers: MAX_PLAYERS,
  description: "正体隠匿系パーティーゲーム。村人陣営と人狼陣営に分かれて戦う。",
  emoji: "🐺",
  rules:
    "昼は話し合いと投票で怪しい人を処刑（同数なら同数の中からランダム、全員棄権なら処刑なし）。夜は人狼が村人を襲撃。死んだ人の役職は終局まで伏せられる。村人陣営は全ての人狼を処刑すれば勝利、人狼陣営は生存人狼数が村人陣営と同数以上になれば勝利。",
  // 部屋の席の数（最少人数がそろえば空席があっても開始できる）
  createOptions: { seats: integerOption(MIN_PLAYERS, MAX_PLAYERS, { default: DEFAULT_SEATS }) },
  ui: {
    category: "Special",
    board: vueBoard(() => import("@engine/ext-werewolf/ui/Werewolf.vue")),
    messages: { ja: ja.werewolf, en: en.werewolf },
    help: werewolfHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [werewolfExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
