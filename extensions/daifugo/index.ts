// @engine/ext-daifugo のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { booleanOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { DaifugoRuleset } from "@engine/ext-daifugo/rules/DaifugoRuleset";
import ja from "@engine/ext-daifugo/locales/ja.json";
import en from "@engine/ext-daifugo/locales/en.json";
import { DaifugoDeterminizer } from "@engine/ext-daifugo/ai/DaifugoDeterminizer";

const daifugoExtension = defineGameExtension({
  type: "daifugo",
  version: "1.0.0",
  name: "大富豪",
  ruleset: DaifugoRuleset,
  minPlayers: 2,
  maxPlayers: 4,
  description: "大富豪（ジョーカー入り54枚）。",
  emoji: "🎴",
  rules:
    "手札を早く出し切り、大富豪を目指すトランプゲームです。オプションで革命（4枚以上の同ランク出しで強弱反転）・8切り（8を出すと場が流れる）といったローカルルールを有効にできます。",
  // 相手の手札・山札を見ずに探索するための決定化（ホストの mcts / minimax が使う）
  determinizer: new DaifugoDeterminizer(),
  // ローカルルール（既定はどちらも無し）
  createOptions: { kakumei: booleanOption, eightGiri: booleanOption },
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-daifugo/ui/Daifugo.vue")),
    messages: { ja: ja.daifugo, en: en.daifugo },
    help: {
      icons: { ranks: "mdi-format-list-numbered", special: "mdi-star-outline" },
      // この部屋で革命・8切りが有効か
      roomRules: (state) => [
        { key: state.kakumei ? "kakumei_on" : "kakumei_off" },
        { key: state.eightGiri ? "eight_on" : "eight_off" },
      ],
    },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [daifugoExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
