// @engine/ext-twin-mirror のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
// ルール（rules/）はステージ集を受け取るだけで、難易度とステージ（puzzles/）は別に持つ。
import { oneOfOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { createTwinMirrorRuleset } from "@engine/ext-twin-mirror/rules/TwinMirrorRuleset";
import { randomStageId } from "@engine/ext-twin-mirror/rules/catalog";
import { TWIN_MIRROR_CATALOG } from "@engine/ext-twin-mirror/puzzles/catalog";
import { twinMirrorHelp } from "@engine/ext-twin-mirror/help";
import ja from "@engine/ext-twin-mirror/locales/ja.json";
import en from "@engine/ext-twin-mirror/locales/en.json";

const stageIds = [
  ...TWIN_MIRROR_CATALOG.stages.map((s) => s.id),
  ...TWIN_MIRROR_CATALOG.tiers.map((t) => randomStageId(t.id)),
];

const twinMirrorExtension = defineGameExtension({
  type: "twin_mirror",
  version: "1.0.0",
  name: "Mirror Twins",
  ruleset: createTwinMirrorRuleset(TWIN_MIRROR_CATALOG),
  minPlayers: 1,
  maxPlayers: 1,
  description: "1つの操作で、鏡写しに動く2つのコマを同時にゴールへ。",
  emoji: "🪞",
  rules:
    "上下左右を1つ選ぶと、青いコマはその向きへ、赤いコマは左右を入れ替えた向きへ同時に1マス進みます。壁に向かうコマはその場に止まります。2つのコマを同時にそれぞれのゴールへ乗せたらクリアです。",
  // 最初から遊ぶステージ（省略すると部屋に入ってから選ぶ）
  // ステージは盤面の中で選ぶので部屋作成画面には出さない
  createOptions: { stageId: oneOfOption(stageIds, { hidden: true }) },
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-twin-mirror/ui/TwinMirror.vue")),
    messages: { ja: ja.twin_mirror, en: en.twin_mirror },
    help: twinMirrorHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [twinMirrorExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
