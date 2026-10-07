// @engine/ext-nonogram のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
// ルール（rules/）は問題集を受け取るだけで、難易度と問題（puzzles/）は別に持つ。
import { oneOfOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { createNonogramRuleset } from "@engine/ext-nonogram/rules/NonogramRuleset";
import { randomPuzzleId } from "@engine/ext-nonogram/rules/catalog";
import { NONOGRAM_CATALOG } from "@engine/ext-nonogram/puzzles/catalog";
import { nonogramHelp } from "@engine/ext-nonogram/help";
import ja from "@engine/ext-nonogram/locales/ja.json";
import en from "@engine/ext-nonogram/locales/en.json";

const puzzleIds = [
  ...NONOGRAM_CATALOG.puzzles.map((p) => p.id),
  ...NONOGRAM_CATALOG.tiers.map((t) => randomPuzzleId(t.id)),
];

const nonogramExtension = defineGameExtension({
  type: "nonogram",
  version: "1.0.0",
  name: "Nonogram",
  ruleset: createNonogramRuleset(NONOGRAM_CATALOG),
  minPlayers: 1,
  maxPlayers: 1,
  description: "数字をヒントにマスを塗ると絵が出てくる、お絵かきパズル。",
  emoji: "🎨",
  rules:
    "行と列の数字は、つながって塗られるマスの長さです。すべての行・列が数字どおりになるようにマスを塗ると、絵が完成してクリアです。",
  // 最初から遊ぶ問題（省略すると部屋に入ってから選ぶ）
  // ステージは盤面の中で選ぶので部屋作成画面には出さない
  createOptions: { puzzleId: oneOfOption(puzzleIds, { hidden: true }) },
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-nonogram/ui/Nonogram.vue")),
    messages: { ja: ja.nonogram, en: en.nonogram },
    help: nonogramHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [nonogramExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
