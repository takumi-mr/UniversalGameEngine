// @engine/ext-one-stroke のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
// ルール（rules/）はステージ集を受け取るだけで、難易度とステージ（puzzles/）は別に持つ。
import { oneOfOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { createOneStrokeRuleset } from "@engine/ext-one-stroke/rules/OneStrokeRuleset";
import { randomStageId } from "@engine/ext-one-stroke/rules/catalog";
import { ONE_STROKE_CATALOG } from "@engine/ext-one-stroke/puzzles/catalog";
import { oneStrokeHelp } from "@engine/ext-one-stroke/help";
import ja from "@engine/ext-one-stroke/locales/ja.json";
import en from "@engine/ext-one-stroke/locales/en.json";

const stageIds = [
  ...ONE_STROKE_CATALOG.stages.map((s) => s.id),
  ...ONE_STROKE_CATALOG.tiers.map((t) => randomStageId(t.id)),
];

const oneStrokeExtension = defineGameExtension({
  type: "one_stroke",
  version: "1.0.0",
  name: "One Stroke",
  ruleset: createOneStrokeRuleset(ONE_STROKE_CATALOG),
  minPlayers: 1,
  maxPlayers: 1,
  description: "スタートから一筆で、すべてのマスを通る線を引こう。",
  emoji: "✏️",
  rules:
    "スタートのマスから上下左右のとなりへ線をのばし、通れるマスをすべて1回ずつ通ったらクリアです。同じマスを2回通ることはできません。",
  // 最初から遊ぶステージ（省略すると部屋に入ってから選ぶ）
  // ステージは盤面の中で選ぶので部屋作成画面には出さない
  createOptions: { stageId: oneOfOption(stageIds, { hidden: true }) },
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-one-stroke/ui/OneStroke.vue")),
    messages: { ja: ja.one_stroke, en: en.one_stroke },
    help: oneStrokeHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [oneStrokeExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
