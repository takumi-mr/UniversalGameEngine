// @engine/ext-texas-holdem のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import {
  DEFAULT_BIG_BLIND,
  DEFAULT_INITIAL_CHIPS,
  TexasHoldemRuleset,
} from "@engine/ext-texas-holdem/rules/TexasHoldemRuleset";
import {
  DEFAULT_BLIND_INCREASE_EVERY,
  TexasHoldemMatchRuleset,
} from "@engine/ext-texas-holdem/rules/TexasHoldemMatchRuleset";
import ja from "@engine/ext-texas-holdem/locales/ja.json";
import en from "@engine/ext-texas-holdem/locales/en.json";

const texasHoldemExtension = defineGameExtension({
  type: "texas_holdem",
  // 1.1.0: 開始時のチップを人ごとに渡せるようにした（トーナメントの持ち越し用）
  version: "1.1.0",
  name: "Texas Hold'em",
  ruleset: TexasHoldemRuleset,
  minPlayers: 2,
  maxPlayers: 6,
  description: "テキサスホールデムポーカー。",
  emoji: "🎰",
  rules: "2枚の手札と5枚の共通カードを組み合わせて最強の役を作ります。",
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-texas-holdem/ui/TexasHoldem.vue")),
    messages: { ja: ja.texas_holdem, en: en.texas_holdem },
  },
});

// 1 ハンドをチップを持ち越して繰り返し、最後の 1 人（またはハンド数の上限でのチップリーダー）が勝ち
const texasHoldemMatchExtension = defineGameExtension({
  type: "texas_holdem_match",
  version: "1.0.0",
  name: "Texas Hold'em Tournament",
  ruleset: TexasHoldemMatchRuleset,
  minPlayers: 2,
  maxPlayers: 6,
  description: "チップを持ち越して何ハンドも戦うテキサスホールデムのトーナメント。",
  emoji: "🏆",
  rules: "チップが無くなった人は脱落し、最後まで残った人が優勝します。",
  createOptions: {
    initialChips: integerOption(100, 100_000, { default: DEFAULT_INITIAL_CHIPS }),
    bigBlind: integerOption(2, 10_000, { default: DEFAULT_BIG_BLIND }),
    blindIncreaseEvery: integerOption(0, 100, { default: DEFAULT_BLIND_INCREASE_EVERY }),
    maxHands: integerOption(0, 1_000, { default: 0 }),
  },
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-texas-holdem/ui/TexasHoldemMatch.vue")),
    messages: { ja: ja.texas_holdem_match, en: en.texas_holdem_match },
    help: {
      // 部屋ごとのチップ・ブラインド・打ち切りのハンド数
      roomRules: ({ settings, smallBlind, bigBlind }) => [
        { key: "chips", params: { chips: settings.initialChips } },
        settings.blindIncreaseEvery > 0
          ? {
              key: "blinds",
              params: { sb: smallBlind, bb: bigBlind, every: settings.blindIncreaseEvery },
            }
          : { key: "blinds_fixed", params: { sb: smallBlind, bb: bigBlind } },
        settings.maxHands > 0
          ? { key: "hands", params: { hands: settings.maxHands } }
          : { key: "hands_unlimited" },
      ],
    },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [
  texasHoldemExtension as unknown as AnyGameExtension,
  texasHoldemMatchExtension as unknown as AnyGameExtension,
] satisfies AnyGameExtension[];
