// 拡張機能のエントリ。ルール（GameDefinition）と画面（ui）を 1 つにまとめて default export する。
// バックエンドはルールだけを使い、ui の board / sound は遅延ロードなので Vue を実行しない。
import { defineGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { NimRuleset } from "./rules";
import { NimTensorAdapter } from "./tensorAdapter";

export default defineGameExtension({
  // 小文字スネークケース。部屋・リプレイ・AI アダプタのキーになる
  type: "nim_template",
  // ルールのバージョン（semver）。状態・アクションの形や遷移を変えたら MAJOR を上げる
  version: "1.0.0",
  name: "Nim",
  ruleset: NimRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "山から交互に石を取り、最後の 1 個を取った人が勝ち。",
  emoji: "🪨",
  rules: "自分の番に 1〜3 個の石を取ります。最後の石を取った人の勝ちです。",
  // 強化学習・外部ボットの対象にしないなら省略する
  tensorAdapter: NimTensorAdapter,
  ui: {
    category: "Puzzles",
    // ゲーム選択画面などに出す画像（省略可）。アイコンは emoji の代わりに、background はカードの背景に出る。
    // 遅延ロードにすると、バンドルでは data URI のチャンクになり画面を出すときに読む（URL の文字列も書ける）
    icon: () => import("./icon.svg"),
    board: vueBoard(() => import("./Board.vue")),
    sound: () => import("./sound"),
    // ロビー・ヘルプに出す文言（ロケールごと。en は必須）。盤面からは t("games.nim_template.xxx") で読める
    messages: {
      ja: {
        name: "石取り（雛形）",
        description: "山から交互に石を取り、最後の 1 個を取った人が勝ち。",
        rules: "自分の番に 1〜3 個の石を取ります。最後の石を取った人の勝ちです。",
      },
      en: {
        name: "Nim (template)",
        description: "Take turns removing stones; whoever takes the last one wins.",
        rules: "On your turn, take 1 to 3 stones. Whoever takes the last stone wins.",
      },
    },
  },
});
