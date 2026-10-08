// @engine/ext-old-maid のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { booleanOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import {
  JijinukiRuleset,
  MAX_PLAYERS,
  OldMaidRuleset,
} from "@engine/ext-old-maid/rules/OldMaidRuleset";
import type { GameHelp } from "@engine/sdk/ui/GameUI";
import type { OldMaidAction, OldMaidState } from "@engine/ext-old-maid/rules/OldMaidRuleset";
import ja from "@engine/ext-old-maid/locales/ja.json";
import en from "@engine/ext-old-maid/locales/en.json";

const board = vueBoard(() => import("@engine/ext-old-maid/ui/OldMaid.vue"));

// 部屋の種類（ババ抜き / ジジ抜き）をヘルプの「この部屋のルール」に出す
const help: GameHelp<OldMaidState, OldMaidAction> = {
  roomRules: (state) => [{ key: state.variant }],
};

const oldMaidExtension = defineGameExtension({
  type: "old_maid",
  // 1.0.1: 終局した状態でも checkWinCondition が決着を返す（勝者の記録・レーティングが取れる）
  version: "1.0.1",
  name: "ババ抜き",
  ruleset: OldMaidRuleset,
  minPlayers: 2,
  maxPlayers: MAX_PLAYERS,
  description: ja.old_maid.description,
  emoji: "🃏",
  rules: ja.old_maid.rules,
  // jiji: true でジジ抜き（ジョーカーなし・1 枚を伏せて抜く）
  createOptions: { jiji: booleanOption },
  ui: {
    category: "Card Games",
    board,
    messages: { ja: ja.old_maid, en: en.old_maid },
    help,
  },
});

// ロビーからジジ抜きを選べるように、同じルールセットをジジ抜き固定で別の種類として並べる
const jijinukiExtension = defineGameExtension({
  type: "old_maid_jiji",
  // 1.0.1: 終局した状態でも checkWinCondition が決着を返す（勝者の記録・レーティングが取れる）
  version: "1.0.1",
  name: "ジジ抜き",
  ruleset: JijinukiRuleset,
  minPlayers: 2,
  maxPlayers: MAX_PLAYERS,
  description: ja.old_maid_jiji.description,
  emoji: "👴",
  rules: ja.old_maid_jiji.rules,
  ui: {
    category: "Card Games",
    board,
    messages: { ja: ja.old_maid_jiji, en: en.old_maid_jiji },
    help,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [
  oldMaidExtension as unknown as AnyGameExtension,
  jijinukiExtension as unknown as AnyGameExtension,
] satisfies AnyGameExtension[];
