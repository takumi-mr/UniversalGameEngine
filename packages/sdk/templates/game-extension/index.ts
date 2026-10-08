// 拡張機能のエントリ。ルール（GameDefinition）と画面（ui）を 1 つにまとめて default export する。
// バックエンドはルールだけを使い、ui の board / sound は遅延ロードなので Vue を実行しない。
import { defineGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { NimRuleset, type NimAction } from "./rules";
import { NimTensorAdapter } from "./tensorAdapter";

export default defineGameExtension({
  // 小文字スネークケース。部屋・リプレイ・AI アダプタのキーになる
  type: "nim_template",
  // ルールのバージョン（semver）。状態・アクションの形や遷移を変えたら MAJOR を上げる
  version: "1.0.0",
  name: "Nim",
  ruleset: NimRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "山から交互に石を取り、最後の 1 個を取った人が勝ち。",
  emoji: "🪨",
  rules: "自分の番に 1〜3 個の石を取ります。最後の石を取った人の勝ちです。",
  // 強化学習・外部ボットの対象にしないなら省略する
  tensorAdapter: NimTensorAdapter,
  ui: {
    category: "Puzzles",
    // ゲーム選択画面などに出す画像（省略可）。アイコンは emoji の代わりに、background はカードの背景に出る。
    // 遅延ロードにすると、バンドルでは data URI のチャンクになり画面を出すときに読む（URL の文字列も書ける）
    icon: () => import("./icon.svg"),
    board: vueBoard(() => import("./Board.vue")),
    sound: () => import("./sound"),
    // ロビー・ヘルプに出す文言（ロケールごと。en は必須）。盤面からは t("games.nim_template.xxx") で読める。
    // ヘルプの章（tabs）・用語集（glossary）・チュートリアル（tutorials）・拒否の理由（rejections）の本文は Markdown。
    // `::board <id>` で help.diagrams の局面を盤面で、`[[id]]` で用語集へのリンクを出せる
    messages: {
      ja: {
        name: "石取り（雛形）",
        description: "山から交互に石を取り、最後の 1 個を取った人が勝ち。",
        rules: "自分の番に 1〜3 個の石を取ります。最後の石を取った人の勝ちです。",
        tabs: {
          rules: {
            label: "ルール",
            title: "最後の 1 個を取ろう",
            content: "1. 自分の番に **1〜3 個**の石を取ります。\n2. 最後の石を取った人の勝ちです。",
          },
          tips: {
            label: "コツ",
            title: "4 の倍数を渡そう",
            content:
              "相手の番に残りが[[multiple_of_four]]なら、あなたの勝ちです。\n\n::board five\n\n> 残り 5 個なら 1 個取れば、相手に 4 個を渡せます。",
          },
        },
        glossary: {
          multiple_of_four: {
            term: "4 の倍数",
            body: "相手が何個取っても、次にあなたが合わせて 4 個になるように取れば、最後の 1 個はあなたのものです。",
          },
        },
        tutorials: {
          basics: {
            title: "勝ち方を覚えよう",
            steps: {
              take: "残りは 7 個。**3 個**取って、相手に 4 個を渡しましょう。",
              win: "相手は 1 個取りました。残りの **3 個**を全部取れば勝ちです！",
            },
            done: "勝ちました！ いつでも[[multiple_of_four]]を渡すのがコツです。",
          },
        },
        rejections: { TOO_MANY: "残りは {stones} 個しかありません。" },
        // 盤面の文言。盤面からは t("games.nim_template.board.xxx") で読む
        board: {
          your_turn: "あなたの番です",
          their_turn: "相手の番です",
          spectating: "観戦中",
          stones_left: "残り {n} 個",
          take: "{n} 個取る",
          resign: "投了",
        },
      },
      en: {
        name: "Nim (template)",
        description: "Take turns removing stones; whoever takes the last one wins.",
        rules: "On your turn, take 1 to 3 stones. Whoever takes the last stone wins.",
        tabs: {
          rules: {
            label: "Rules",
            title: "Take the last stone",
            content:
              "1. On your turn, take **1 to 3** stones.\n2. Whoever takes the last stone wins.",
          },
          tips: {
            label: "Tips",
            title: "Leave a multiple of four",
            content:
              "If your opponent must move with a [[multiple_of_four]] left, you win.\n\n::board five\n\n> With 5 left, take 1 and leave 4.",
          },
        },
        glossary: {
          multiple_of_four: {
            term: "Multiple of four",
            body: "Whatever your opponent takes, take enough to make four together. The last stone will be yours.",
          },
        },
        tutorials: {
          basics: {
            title: "Learn the winning plan",
            steps: {
              take: "7 stones are left. Take **3** so your opponent faces 4.",
              win: "Your opponent took 1. Take the last **3** to win!",
            },
            done: "You won! Always leave a [[multiple_of_four]].",
          },
        },
        rejections: { TOO_MANY: "Only {stones} stones are left." },
        board: {
          your_turn: "Your turn",
          their_turn: "Opponent's turn",
          spectating: "Spectating",
          stones_left: "{n} stones left",
          take: "Take {n}",
          resign: "Resign",
        },
      },
    },
    // ヘルプのうちコードで書くもの（省略可）。局面は ctx.start()（全員が着席して開始した状態）を書き換えて作る。
    // あなた（盤面の閲覧者）は "you"、相手は "cpu1"。`uge-ext check` が通して遊べるかを確かめる
    help: {
      // 盤面が props.hint（おすすめの手）を描く（Board.vue）。対局画面に「ヒント」ボタンが出る
      hints: true,
      diagrams: {
        five: { setup: (ctx) => ({ ...ctx.start(), stones: 5 }), hint: { type: "TAKE", count: 1 } },
      },
      tutorials: {
        basics: {
          setup: (ctx) => ({ ...ctx.start(), stones: 7 }),
          steps: [
            {
              id: "take",
              expect: (a) => a.type === "TAKE" && a.count === 3,
              hint: { type: "TAKE", count: 3 },
              reply: (): NimAction[] => [{ type: "TAKE", count: 1, playerId: "cpu1" }],
            },
            {
              id: "win",
              expect: (a) => a.type === "TAKE" && a.count === 3,
              hint: { type: "TAKE", count: 3 },
            },
          ],
        },
      },
    },
  },
});
