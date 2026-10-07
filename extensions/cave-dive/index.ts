// @engine/ext-cave-dive のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { oneOfOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import {
  CaveDiveRuleset,
  DECISION_TIME_CHOICES_MS,
  DEFAULT_DECISION_TIME_MS,
} from "@engine/ext-cave-dive/rules/CaveDiveRuleset";
import ja from "@engine/ext-cave-dive/locales/ja.json";
import en from "@engine/ext-cave-dive/locales/en.json";

const caveDiveExtension = defineGameExtension({
  type: "cave_dive",
  version: "1.0.0",
  name: "掘るか、逃げるか",
  ruleset: CaveDiveRuleset,
  minPlayers: 2,
  maxPlayers: 8,
  description: "欲張るか、降りるか。全員同時に秘密で決めるプッシュ・ユア・ラック。",
  emoji: "⛏️",
  rules:
    "洞窟でカードをめくるたびに、残るか逃げるかを全員同時に秘密で選びます。宝は残っている人で山分け、同じ罠が2枚出たら崩落して残っていた人はそのラウンドの宝を失います。逃げたのが1人だけなら道端の端数も独り占め。5ラウンドの合計が最多の人が勝ち。松明は1回だけ次のカードを覗けます。",
  // 分岐点ごとの制限時間（ミリ秒。0 なら無制限）
  createOptions: {
    decisionTimeMs: oneOfOption(DECISION_TIME_CHOICES_MS, { default: DEFAULT_DECISION_TIME_MS }),
  },
  ui: {
    category: "Card Games",
    board: vueBoard(() => import("@engine/ext-cave-dive/ui/CaveDive.vue")),
    messages: { ja: ja.cave_dive, en: en.cave_dive },
    help: {
      // 分岐点ごとの制限時間（0 なら無制限。時間切れは「逃げる」）
      roomRules: (state) => [
        state.decisionTimeMs > 0
          ? { key: "time", params: { seconds: Math.round(state.decisionTimeMs / 1000) } }
          : { key: "time_unlimited" },
      ],
    },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [caveDiveExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
