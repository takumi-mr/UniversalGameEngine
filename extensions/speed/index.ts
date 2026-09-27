// @engine/ext-speed のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { SpeedRuleset } from "@engine/ext-speed/rules/SpeedRuleset";
import ja from "@engine/ext-speed/locales/ja.json";
import en from "@engine/ext-speed/locales/en.json";

const speedExtension = defineGameExtension({
  type: "speed",
  version: "1.0.0",
  name: "Speed",
  ruleset: SpeedRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "トランプの「スピード」。場札と±1の数字のカードを素早く出せ！",
  emoji: "⚡",
  rules:
    "台札と数字が1つ違い（A-2-3...K-A）のカードを、手札から場に出します。手札は山札から自動で5枚まで補充されます。先に全て出し切った方の勝ちです。詰まったら「めくる」ボタンで脇の札を台札に移動します。",
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-speed/ui/Speed.vue")),
    messages: { ja: ja.speed, en: en.speed },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [speedExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
