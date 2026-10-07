// @engine/ext-minesweeper のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { MinesweeperRuleset } from "@engine/ext-minesweeper/rules/MinesweeperRuleset";
import { minesweeperHelp } from "@engine/ext-minesweeper/help";
import ja from "@engine/ext-minesweeper/locales/ja.json";
import en from "@engine/ext-minesweeper/locales/en.json";

const minesweeperExtension = defineGameExtension({
  type: "minesweeper",
  version: "1.0.0",
  name: "Minesweeper",
  ruleset: MinesweeperRuleset,
  minPlayers: 1,
  maxPlayers: 1,
  description: "古典的なマインスイーパー。地雷を避けて全ての安全なマスを開けよう。",
  emoji: "💣",
  rules:
    "数字をヒントに地雷がないマスを開けていくパズルゲームです。全ての安全なマスを開けるとクリア、地雷を開けるとゲームオーバーです。",
  createOptions: {
    rows: integerOption(2, 50, { default: 10 }),
    cols: integerOption(2, 50, { default: 10 }),
    mineCount: integerOption(1, 2499, { default: 10 }),
  },
  // 地雷は盤面より少なくないと初期化が終わらない
  refineCreateOptions: (options) => {
    const rows = typeof options.rows === "number" ? options.rows : 10;
    const cols = typeof options.cols === "number" ? options.cols : 10;
    if (typeof options.mineCount === "number" && options.mineCount >= rows * cols) {
      const { mineCount: _dropped, ...rest } = options;
      return rest;
    }
    return options;
  },
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-minesweeper/ui/Minesweeper.vue")),
    messages: { ja: ja.minesweeper, en: en.minesweeper },
    help: minesweeperHelp,
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [minesweeperExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
