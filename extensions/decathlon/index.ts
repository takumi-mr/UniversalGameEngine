// @engine/ext-decathlon のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension } from "@engine/sdk/ui/GameUI";
import {
  DecathlonRuleset,
  DEFAULT_EVENT_COUNT,
} from "@engine/ext-decathlon/rules/DecathlonRuleset";
import { gameTypeListOption } from "@engine/ext-decathlon/rules/options";
import ja from "@engine/ext-decathlon/locales/ja.json";
import en from "@engine/ext-decathlon/locales/en.json";

const decathlonExtension = defineGameExtension({
  type: "decathlon",
  version: "1.0.0",
  name: "十種競技",
  ruleset: DecathlonRuleset,
  minPlayers: 2,
  maxPlayers: 4,
  description: "いろんなゲームを種目として渡り歩く総合戦。負けている人が次の種目を選ぶ。",
  emoji: "🏅",
  rules:
    "5 種目の総合得点を競います。各種目の前に最下位の人が 3 つの候補から種目を選び、出場者は「強気」か「堅実」かを秘密で宣言。勝ち 2 点・引き分け 1 点、強気で勝てば 2 倍、強気で勝てなければ 0 点で相手に +1。点差が開くと最下位ボーナス、最終種目は得点 2 倍。",
  createOptions: {
    eventCount: integerOption(1, 20, { default: DEFAULT_EVENT_COUNT }),
    gamePool: gameTypeListOption,
  },
  ui: {
    category: "Special",
    messages: { ja: ja.decathlon, en: en.decathlon },
    help: {
      roomRules: (state) => [
        { key: "events", params: { count: state.eventCount, pool: state.gamePool.length } },
      ],
    },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [decathlonExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
