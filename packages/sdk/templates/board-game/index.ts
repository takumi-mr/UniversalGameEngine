// 拡張機能のエントリ。ルール（GameDefinition）と画面（ui）を 1 つにまとめて default export する。
// バックエンドはルールだけを使い、ui の board / sound は遅延ロードなので Vue を実行しない。
import { defineGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import {
  BreakthroughRuleset,
  CELLS,
  type BreakthroughAction,
  type BreakthroughSeat,
  type BreakthroughState,
} from "./rules";
import { BreakthroughTensorAdapter } from "./tensorAdapter";

/** ヘルプの局面: 指定のマスにだけ駒を置いた盤（index = y * 6 + x。あなた = "1" は下から上へ進む） */
const boardWith = (pieces: Partial<Record<number, BreakthroughSeat>>) =>
  Array.from({ length: CELLS }, (_, i) => pieces[i] ?? null);

/** あなたの駒 (2,2) が、斜め前 (3,1) の相手の駒を取れる局面 */
const captureScene = (state: BreakthroughState): BreakthroughState => ({
  ...state,
  board: boardWith({ 14: "1", 30: "1", 9: "2", 5: "2" }),
});

export default defineGameExtension({
  // 小文字スネークケース。部屋・リプレイ・AI アダプタのキーになる
  type: "breakthrough_template",
  // ルールのバージョン（semver）。状態・アクションの形や遷移を変えたら MAJOR を上げる
  version: "1.0.0",
  name: "Breakthrough",
  ruleset: BreakthroughRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "駒を前へ進め、相手の陣地の一番奥にたどり着いた人が勝ち。",
  emoji: "♟️",
  rules:
    "駒を 1 マス前か斜め前へ進めます。斜め前の相手の駒は取れます。相手の陣地の一番奥に駒を進めた人の勝ちです。",
  // 強化学習・外部ボットの対象にしないなら省略する
  tensorAdapter: BreakthroughTensorAdapter,
  ui: {
    category: "Board Games",
    icon: () => import("./icon.svg"),
    board: vueBoard(() => import("./Board.vue")),
    sound: () => import("./sound"),
    // ロビー・ヘルプに出す文言（ロケールごと。en は必須）。盤面からは t("games.breakthrough_template.xxx") で読める
    messages: {
      ja: {
        name: "ブレイクスルー（雛形）",
        description: "駒を前へ進め、相手の陣地の一番奥にたどり着いた人が勝ち。",
        rules:
          "駒を 1 マス前か斜め前へ進めます。斜め前の相手の駒は取れます。相手の陣地の一番奥に駒を進めた人の勝ちです。",
        tabs: {
          rules: {
            label: "ルール",
            title: "一番奥を目指そう",
            content:
              "1. 自分の番に、駒を 1 つ選んで **1 マス前か斜め前**へ進めます。\n" +
              "2. 斜め前に相手の駒があれば[[capture]]できます。真っすぐ前の駒は取れません。\n" +
              "3. 相手の陣地の**一番奥の列**に駒を進めた人の勝ちです。相手の駒を全部取っても、相手が動けなくなっても勝ちです。\n\n" +
              "::board capture",
          },
        },
        glossary: {
          capture: {
            term: "取る",
            body: "斜め前の相手の駒のマスに進み、その駒を盤から取り除くこと。",
          },
        },
        tutorials: {
          basics: {
            title: "取って、突破しよう",
            steps: {
              capture: "光っている駒を選び、斜め前の相手の駒を**取りましょう**。",
              win: "一番奥の列まであと 1 マス。前へ進めば**勝ち**です！",
            },
            done: "突破しました！ 守りの薄い列を見つけるのがコツです。",
          },
        },
        rejections: {
          NOT_YOUR_PIECE: "自分の駒を選んでください。",
          BLOCKED: "真っすぐ前の駒は取れません。",
        },
        // 盤面の文言。盤面からは t("games.breakthrough_template.board.xxx") で読む
        board: {
          your_turn: "あなたの番です",
          their_turn: "相手の番です",
          spectating: "観戦中",
          resign: "投了",
        },
      },
      en: {
        name: "Breakthrough (template)",
        description: "Advance your pieces; the first to reach the far row wins.",
        rules:
          "Move a piece one square forward or diagonally forward. You can capture diagonally. Reach your opponent's back row to win.",
        tabs: {
          rules: {
            label: "Rules",
            title: "Reach the far row",
            content:
              "1. On your turn, move one piece **one square forward or diagonally forward**.\n" +
              "2. You can [[capture]] an opponent's piece diagonally forward, but not straight ahead.\n" +
              "3. The first to reach the opponent's **back row** wins. Capturing every piece or leaving the opponent without moves also wins.\n\n" +
              "::board capture",
          },
        },
        glossary: {
          capture: {
            term: "Capture",
            body: "Moving onto a diagonally forward square held by the opponent, removing that piece.",
          },
        },
        tutorials: {
          basics: {
            title: "Capture and break through",
            steps: {
              capture: "Select the highlighted piece and **capture** the piece diagonally ahead.",
              win: "One square from the back row. Move forward to **win**!",
            },
            done: "You broke through! Look for a column with weak defense.",
          },
        },
        rejections: {
          NOT_YOUR_PIECE: "Select one of your own pieces.",
          BLOCKED: "You can't capture straight ahead.",
        },
        board: {
          your_turn: "Your turn",
          their_turn: "Opponent's turn",
          spectating: "Spectating",
          resign: "Resign",
        },
      },
    },
    // ヘルプのうちコードで書くもの。局面は ctx.start()（全員が着席して開始した状態）を書き換えて作る。
    // あなた（盤面の閲覧者）は "you"（席 "1"、先手）、相手は "cpu1"。`uge-ext check` が通して遊べるかを確かめる
    help: {
      // 盤面が props.hint（おすすめの手）を描く（Board.vue）。対局画面に「ヒント」ボタンが出る
      hints: true,
      diagrams: {
        capture: {
          setup: (ctx) => captureScene(ctx.start()),
          hint: { type: "MOVE", from: 14, to: 9 },
        },
      },
      tutorials: {
        basics: {
          setup: (ctx) => captureScene(ctx.start()),
          steps: [
            {
              id: "capture",
              expect: (a) => a.type === "MOVE" && a.from === 14 && a.to === 9,
              hint: { type: "MOVE", from: 14, to: 9 },
              reply: (): BreakthroughAction[] => [
                { type: "MOVE", from: 5, to: 11, playerId: "cpu1" },
              ],
            },
            {
              id: "win",
              expect: (a) => a.type === "MOVE" && a.to < 6,
              hint: { type: "MOVE", from: 9, to: 3 },
            },
          ],
        },
      },
    },
  },
});
