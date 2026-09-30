// @engine/ext-go のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption, numberOption } from "@engine/sdk";
import {
  defineGameExtension,
  type AnyGameExtension,
  type HelpRoomRule,
  vueBoard,
} from "@engine/sdk/ui/GameUI";
import { GoRuleset } from "@engine/ext-go/rules/GoRuleset";
import { GoTensorAdapter } from "@engine/ext-go/ai/GoTensorAdapter";
import ja from "@engine/ext-go/locales/ja.json";
import en from "@engine/ext-go/locales/en.json";

const goExtension = defineGameExtension({
  type: "go",
  version: "1.0.0",
  name: "Go",
  ruleset: GoRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "囲碁 (9x9, 13x13, 19x19)。Tromp-Taylor集計対応。",
  emoji: "⚪",
  rules: "石で盤面の囲いを広げ、陣地の広さを競います。",
  tensorAdapter: GoTensorAdapter,
  createOptions: { size: integerOption(5, 19), komi: numberOption(0, 100) },
  ui: {
    category: "Board Games",
    board: vueBoard(() => import("@engine/ext-go/ui/Go.vue")),
    messages: { ja: ja.go, en: en.go },
    help: {
      // 部屋ごとに盤の大きさ・コミが変わる
      roomRules: (state): HelpRoomRule[] => [
        { key: "board", params: { size: state.size } },
        { key: "komi", params: { komi: state.komi } },
      ],
    },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [goExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
