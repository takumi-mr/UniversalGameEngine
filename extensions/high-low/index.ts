// @engine/ext-high-low のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { HighLowRuleset } from "@engine/ext-high-low/rules/HighLowRuleset";
import ja from "@engine/ext-high-low/locales/ja.json";
import en from "@engine/ext-high-low/locales/en.json";
import { HighLowDeterminizer } from "@engine/ext-high-low/ai/HighLowDeterminizer";
import {
  DEFAULT_TARGET_WINS,
  HighLowMatchRuleset,
} from "@engine/ext-high-low/rules/HighLowMatchRuleset";
import { HighLowMatchDeterminizer } from "@engine/ext-high-low/ai/HighLowMatchDeterminizer";

const highLowExtension = defineGameExtension({
  type: "high_low",
  // 1.0.1: 1 人のときに空席へ手番を回して止まっていたのを直した（止まる前までの手順は同じなのでパッチ）
  version: "1.0.1",
  name: "High-Low Card",
  ruleset: HighLowRuleset,
  minPlayers: 1,
  maxPlayers: 2,
  description: "引いたカードの強さで競うカードゲーム。",
  emoji: "🃏",
  rules: "次に引くカードが現在のカードより「高い」か「低い」かを予想します。",
  // 相手の手札・山札を見ずに探索するための決定化（ホストの mcts / minimax が使う）
  determinizer: new HighLowDeterminizer(),
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-high-low/ui/HighLow.vue")),
    messages: { ja: ja.high_low, en: en.high_low },
  },
});

// 1 ゲームを繰り返し、先に targetWins 勝した人が勝ち
const highLowMatchExtension = defineGameExtension({
  type: "high_low_match",
  version: "1.0.0",
  name: "High-Low Match",
  ruleset: HighLowMatchRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "ハイ＆ローを何ゲームも続け、先に決められた数だけ勝った人の勝ち。",
  emoji: "🃏",
  rules: "1 ゲームは 5 点先取。先に 2 勝（3 本勝負）した人が試合の勝者です。",
  createOptions: { targetWins: integerOption(1, 5, { default: DEFAULT_TARGET_WINS }) },
  determinizer: new HighLowMatchDeterminizer(),
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-high-low/ui/HighLowMatch.vue")),
    messages: { ja: ja.high_low_match, en: en.high_low_match },
    help: { roomRules: (state) => [{ key: "match", params: { wins: state.targetWins } }] },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [
  highLowExtension as unknown as AnyGameExtension,
  highLowMatchExtension as unknown as AnyGameExtension,
] satisfies AnyGameExtension[];
