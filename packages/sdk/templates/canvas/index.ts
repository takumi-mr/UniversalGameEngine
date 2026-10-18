// 拡張機能のエントリ。ルール（GameDefinition）と画面（ui）を 1 つにまとめて default export する。
// バックエンドはルールだけを使い、ui の board は遅延ロード（() => import("./board")）なので画面のコードを実行しない。
import { defineGameExtension } from "@engine/sdk/ui/GameUI";
import { CELLS, GomokuRuleset, SIZE, type GomokuSeat, type GomokuState } from "./rules";

/** ヘルプの局面: 指定の交点にだけ石を置いた盤（あなた = 黒 "1"、相手 = 白 "2"） */
const withStones = (state: GomokuState, black: number[], white: number[]): GomokuState => ({
  ...state,
  board: Array.from({ length: CELLS }, (_, i): GomokuSeat | null =>
    black.includes(i) ? "1" : white.includes(i) ? "2" : null,
  ),
});
/** 真ん中の行（y = 4）に黒が 4 つ。右端（x = 6）に置けば 5 つ */
const ROW = 4 * SIZE;
const fourInARow = (state: GomokuState) =>
  withStones(state, [ROW + 2, ROW + 3, ROW + 4, ROW + 5], [ROW + 1, 3 * SIZE + 3, 5 * SIZE + 4]);

export default defineGameExtension({
  // 小文字スネークケース。部屋・リプレイのキーになる
  type: "gomoku_template",
  // ルールのバージョン（semver）。状態・アクションの形や遷移を変えたら MAJOR を上げる
  version: "1.0.0",
  name: "Gomoku",
  ruleset: GomokuRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "交互に石を置き、縦・横・斜めに 5 つ並べた人が勝ち。",
  emoji: "⚫",
  rules: "交互に石を 1 つずつ置きます。縦・横・斜めのどれかに 5 つ以上並べた人の勝ちです。",
  ui: {
    category: "Board Games",
    icon: () => import("./icon.svg"),
    // Vue を使わない盤面: defineGameBoard({ mount }) を default export するファイルを遅延ロードする
    board: () => import("./board"),
    // ロビー・ヘルプに出す文言（ロケールごと。en は必須）。盤面からは ctx.i18n.t("games.gomoku_template.xxx") で読める
    messages: {
      ja: {
        name: "五目並べ（雛形）",
        description: "交互に石を置き、縦・横・斜めに 5 つ並べた人が勝ち。",
        rules: "交互に石を 1 つずつ置きます。縦・横・斜めのどれかに 5 つ以上並べた人の勝ちです。",
        tabs: {
          rules: {
            label: "ルール",
            title: "5 つ並べよう",
            content:
              "1. 黒から交互に、空いている交点に石を 1 つ置きます。\n" +
              "2. 縦・横・斜めのどれかに **5 つ以上**並べた人の勝ちです。\n" +
              "3. 盤が埋まったら引き分けです。\n\n" +
              "::board four",
          },
        },
        tutorials: {
          basics: {
            title: "5 つ目を置こう",
            steps: { win: "黒が 4 つ並んでいます。光っている交点に置いて **5 つ**にしましょう。" },
            done: "勝ちました！ 両端が空いた 4 つは、相手が片方しか止められません。",
          },
        },
        rejections: { OCCUPIED: "そこにはもう石があります。" },
        // 盤面の文言。盤面からは ctx.i18n.t("games.gomoku_template.board.xxx") で読む
        board: {
          your_turn: "あなたの番です",
          their_turn: "相手の番です",
          spectating: "観戦中",
          resign: "投了",
          board_label: "五目並べの盤",
        },
      },
      en: {
        name: "Gomoku (template)",
        description: "Take turns placing stones; the first to make five in a row wins.",
        rules:
          "Take turns placing one stone. The first to line up five or more in a row, column or diagonal wins.",
        tabs: {
          rules: {
            label: "Rules",
            title: "Make five in a row",
            content:
              "1. Black moves first; take turns placing a stone on an empty point.\n" +
              "2. The first to line up **five or more** horizontally, vertically or diagonally wins.\n" +
              "3. If the board fills up, the game is a draw.\n\n" +
              "::board four",
          },
        },
        tutorials: {
          basics: {
            title: "Place the fifth stone",
            steps: {
              win: "Black has four in a row. Place a stone on the highlighted point to make **five**.",
            },
            done: "You won! An open four can only be blocked on one end.",
          },
        },
        rejections: { OCCUPIED: "There is already a stone there." },
        board: {
          your_turn: "Your turn",
          their_turn: "Opponent's turn",
          spectating: "Spectating",
          resign: "Resign",
          board_label: "Gomoku board",
        },
      },
    },
    // ヘルプのうちコードで書くもの。局面は ctx.start()（全員が着席して開始した状態）を書き換えて作る。
    // あなた（盤面の閲覧者）は "you"（黒、先手）。`uge-ext check` が通して遊べるかを確かめる
    help: {
      // 盤面が props.hint（おすすめの手）を描く（board.ts）。対局画面に「ヒント」ボタンが出る
      hints: true,
      diagrams: {
        four: {
          setup: (ctx) => fourInARow(ctx.start()),
          hint: { type: "PLACE", cell: ROW + 6 },
        },
      },
      tutorials: {
        basics: {
          setup: (ctx) => fourInARow(ctx.start()),
          steps: [
            {
              id: "win",
              expect: (a) => a.type === "PLACE" && a.cell === ROW + 6,
              hint: { type: "PLACE", cell: ROW + 6 },
            },
          ],
        },
      },
    },
  },
});
