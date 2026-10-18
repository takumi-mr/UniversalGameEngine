// 拡張機能のエントリ。ルール（GameDefinition）と画面（ui）を 1 つにまとめて default export する。
// サーバーもこのファイルを読むので、トップレベルで Vue を import しない（盤面は vueBoard の遅延ロード）。
import { integerOption } from "@takumi-mr/uge-sdk";
import { defineGameExtension, vueBoard } from "@takumi-mr/uge-sdk/ui/GameUI";
import { ConnectFourRuleset, DEFAULT_CONNECT, MAX_CONNECT, MIN_CONNECT } from "./rules";
import { ConnectFourTensorAdapter } from "./tensorAdapter";

export default defineGameExtension({
  // 小文字スネークケース。部屋・リプレイ・AI アダプタのキーになる
  type: "connect_four",
  // ルールのバージョン（semver）。状態・アクションの形や遷移を変えたら MAJOR を上げる
  // 1.1.0: 並べる数（connect）を部屋作成時に選べるようにした（無い記録は 4 として動くのでマイナー）
  version: "1.1.0",
  name: "Connect Four",
  ruleset: ConnectFourRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "Drop discs into a 7×6 grid; four in a row wins.",
  emoji: "🔴",
  rules: "Take turns dropping a disc into a column. Connect four of your discs in a line to win.",
  // 部屋作成時に選べるルール。部品で書くと部屋作成画面に入力欄が出る（文言は messages の options.<key>）。
  // default はルールセットが options を省いたときの値と同じにする（uge-ext check の createOptionDefaults が確かめる）
  createOptions: {
    connect: integerOption(MIN_CONNECT, MAX_CONNECT, { default: DEFAULT_CONNECT }),
  },
  // 強化学習・外部ボット（gRPC）の対象にする
  tensorAdapter: ConnectFourTensorAdapter,
  ui: {
    category: "Board Games",
    // 盤は 3D（Board.vue が three/ConnectFour3D.ts を載せる）。three はホストが渡すので、盤面の遅延チャンクの中だけで使う
    board: vueBoard(() => import("./Board.vue")),
    // 効果音（Kenney の素材を同梱）
    sound: () => import("./sound"),
    // ロビー・ヘルプに出す文言と、盤面の文言（ロケールごと。en は必須）。
    // ホストが games.connect_four の下に取り込むので、盤面からは t("games.connect_four.xxx") で読める
    messages: {
      ja: {
        name: "四目並べ",
        description: "7×6 の盤に交互に石を落とし、4 つ並べた人の勝ち。",
        rules:
          "自分の番に、石を落とす列を選びます。石はその列のいちばん下の空きマスに入ります。" +
          "縦・横・斜めのどれかに自分の石を 4 つ並べた人の勝ちです。盤が埋まったら引き分けです。",
        options: {
          connect: { label: "並べる数", hint: "この数だけ並べた人の勝ち（既定は 4）" },
        },
        board: {
          your_turn: "あなたの番です。列を選んでください",
          their_turn: "相手の番です",
          spectating: "観戦中",
          you_win: "あなたの勝ち！",
          you_lose: "あなたの負け",
          draw: "引き分け",
          winner: "{name} の勝ち",
          resign: "投了",
          you: "あなた",
        },
      },
      en: {
        name: "Connect Four",
        description: "Drop discs into a 7×6 grid; four in a row wins.",
        rules:
          "On your turn, choose a column to drop a disc into; it falls to the lowest empty cell. " +
          "Connect four of your discs vertically, horizontally, or diagonally to win. A full board is a draw.",
        options: {
          connect: { label: "Discs in a row", hint: "Line up this many to win (default 4)" },
        },
        board: {
          your_turn: "Your turn — choose a column",
          their_turn: "Opponent's turn",
          spectating: "Spectating",
          you_win: "You win!",
          you_lose: "You lose",
          draw: "Draw",
          winner: "{name} wins",
          resign: "Resign",
          you: "You",
        },
      },
    },
  },
});
