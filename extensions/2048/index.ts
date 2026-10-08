// @engine/ext-2048 のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption, oneOfOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import {
  DEFAULT_SIZE,
  DEFAULT_TARGET,
  Game2048Ruleset,
  MAX_SIZE,
  MIN_SIZE,
  TARGETS,
} from "@engine/ext-2048/rules/Game2048Ruleset";
import { game2048Help } from "@engine/ext-2048/help";
import ja from "@engine/ext-2048/locales/ja.json";
import en from "@engine/ext-2048/locales/en.json";

const game2048Extension = defineGameExtension({
  type: "game_2048",
  // 1.0.1: 終局した状態でも checkWinCondition が決着を返す（勝者の記録・レーティングが取れる）
  version: "1.0.1",
  name: "2048",
  ruleset: Game2048Ruleset,
  minPlayers: 1,
  maxPlayers: 1,
  description: ja.game_2048.description,
  emoji: "🔢",
  rules: ja.game_2048.rules,
  createOptions: {
    size: integerOption(MIN_SIZE, MAX_SIZE, { default: DEFAULT_SIZE }),
    // 目標の数字（256〜8192 の 2 のべき）
    target: oneOfOption(TARGETS, { default: DEFAULT_TARGET }),
  },
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-2048/ui/Game2048.vue")),
    messages: { ja: ja.game_2048, en: en.game_2048 },
    help: game2048Help,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [game2048Extension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
