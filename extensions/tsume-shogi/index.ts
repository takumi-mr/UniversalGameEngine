// @engine/ext-tsume-shogi のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
// ルール（rules/）は問題集を受け取るだけで、難易度と問題の局面（puzzles/）は別に持つ。
import { oneOfOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { createTsumeShogiRuleset } from "@engine/ext-tsume-shogi/rules/TsumeShogiRuleset";
import { randomStageId } from "@engine/ext-tsume-shogi/rules/catalog";
import { TSUME_CATALOG } from "@engine/ext-tsume-shogi/puzzles/catalog";
import { tsumeShogiHelp } from "@engine/ext-tsume-shogi/help";
import ja from "@engine/ext-tsume-shogi/locales/ja.json";
import en from "@engine/ext-tsume-shogi/locales/en.json";

const stageIds = [
  ...TSUME_CATALOG.stages.map((s) => s.id),
  ...TSUME_CATALOG.tiers.map((t) => randomStageId(t.id)),
];

const tsumeShogiExtension = defineGameExtension({
  type: "tsume_shogi",
  version: "1.0.0",
  name: "Tsume Shogi",
  ruleset: createTsumeShogiRuleset(TSUME_CATALOG),
  minPlayers: 1,
  maxPlayers: 1,
  description: "王手の連続で玉を詰ませる、将棋のパズル。1 手詰から 7 手詰まで。",
  emoji: "☗",
  rules:
    "攻め方（先手）を指して、決められた手数以内に相手の玉を詰ませればクリアです。攻め方は毎手王手をかけなければならず、玉方は残りの駒をすべて持ち駒にして、いちばん長く逃げる手を自動で指します。",
  // 最初から遊ぶ問題（省略すると部屋に入ってから選ぶ）
  // ステージは盤面の中で選ぶので部屋作成画面には出さない
  createOptions: { stageId: oneOfOption(stageIds, { hidden: true }) },
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-tsume-shogi/ui/TsumeShogi.vue")),
    sound: () => import("@engine/ext-tsume-shogi/ui/sound/tsumeShogi"),
    messages: { ja: ja.tsume_shogi, en: en.tsume_shogi },
    help: tsumeShogiHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [tsumeShogiExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
