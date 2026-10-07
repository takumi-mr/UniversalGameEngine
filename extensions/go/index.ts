// @engine/ext-go のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { numberOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { DEFAULT_KOMI, GoRuleset } from "@engine/ext-go/rules/GoRuleset";
import { GoTensorAdapter } from "@engine/ext-go/ai/GoTensorAdapter";
import { goHelp } from "@engine/ext-go/help";
import ja from "@engine/ext-go/locales/ja.json";
import en from "@engine/ext-go/locales/en.json";

const goExtension = defineGameExtension({
  type: "go",
  version: "1.0.0",
  name: "Go",
  ruleset: GoRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "囲碁（19 路）。榧の足付き碁盤で、Tromp-Taylor 集計。",
  emoji: "⚪",
  rules: "石で盤面の囲いを広げ、陣地の広さを競います。",
  tensorAdapter: GoTensorAdapter,
  // 盤は 19 路に固定（大きさは選べない）。コミだけ部屋ごとに決められる
  createOptions: { komi: numberOption(0, 100, { default: DEFAULT_KOMI, step: 0.5 }) },
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-go/ui/Go.vue")),
    sound: () => import("@engine/ext-go/ui/sound/go"),
    messages: { ja: ja.go, en: en.go },
    help: goHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [goExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
