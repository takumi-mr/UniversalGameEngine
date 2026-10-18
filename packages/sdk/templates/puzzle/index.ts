// 拡張機能のエントリ。ルール（GameDefinition）と画面（ui）を 1 つにまとめて default export する。
// バックエンドはルールだけを使い、ui の board は遅延ロードなので Vue を実行しない。
// ルール（rules.ts）はステージ集を受け取るだけで、ステージ（puzzles/）は別に持つ。
import { oneOfOption } from "@engine/sdk";
import { defineGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { SLIDE_STAGES } from "./puzzles/stages";
import { createSlideRuleset } from "./rules";

export default defineGameExtension({
  // 小文字スネークケース。部屋・リプレイのキーになる
  type: "slide_template",
  // ルールのバージョン（semver）。状態・アクションの形や遷移を変えたら MAJOR を上げる
  version: "1.0.0",
  name: "Sliding Stones",
  ruleset: createSlideRuleset(SLIDE_STAGES),
  // 1 人用
  minPlayers: 1,
  maxPlayers: 1,
  description: "石を押すと壁に当たるまで滑る。全部の的に石を載せよう。",
  emoji: "🧊",
  rules:
    "石を上下左右に押すと、壁か別の石に当たるまで滑ります。全部の的に石を載せたらクリアです。少ない手数で解くほど星が増えます。",
  // 最初に遊ぶステージ（省くと最初のステージ）。ステージは盤面の中で選ぶので、部屋作成画面には出さない
  createOptions: {
    stageId: oneOfOption(
      SLIDE_STAGES.map((s) => s.id),
      { hidden: true },
    ),
  },
  ui: {
    category: "Puzzles",
    icon: () => import("./icon.svg"),
    board: vueBoard(() => import("./Board.vue")),
    // ロビー・ヘルプに出す文言（ロケールごと。en は必須）。盤面からは t("games.slide_template.xxx") で読める
    messages: {
      ja: {
        name: "すべり石（雛形）",
        description: "石を押すと壁に当たるまで滑る。全部の的に石を載せよう。",
        rules:
          "石を上下左右に押すと、壁か別の石に当たるまで滑ります。全部の的に石を載せたらクリアです。少ない手数で解くほど星が増えます。",
        tabs: {
          rules: {
            label: "ルール",
            title: "止まるまで滑る",
            content:
              "1. 石を選び、行き先を選ぶと、その向きへ**壁か別の石に当たるまで**滑ります。途中では止まれません。\n" +
              "2. 全部の的（◎）に石を載せたらクリアです。\n" +
              "3. [[par]]で解くと星 3 つ、2 手多いまでなら 2 つです。\n\n" +
              "::board first",
          },
        },
        glossary: {
          par: { term: "最短手数", body: "そのステージを解ける、いちばん少ない手数。" },
        },
        tutorials: {
          basics: {
            title: "石を滑らせよう",
            steps: { slide: "石を選んで、右へ押しましょう。壁に当たるまで滑ります。" },
            done: "クリア！ 止めたい所の先に、壁か石があるかを探すのがコツです。",
          },
        },
        rejections: {
          ALREADY_SOLVED: "このステージはもう解けています。次のステージを選んでください。",
        },
        // 盤面の文言。盤面からは t("games.slide_template.board.xxx") で読む
        board: {
          moves: "{moves} 手（最短 {par} 手）",
          solved: "クリア！",
          next: "次のステージ",
          undo: "一手戻す",
          reset: "やり直す",
          stages: "ステージ",
          tiers: { easy: "やさしい", normal: "ふつう", hard: "むずかしい" },
        },
      },
      en: {
        name: "Sliding Stones (template)",
        description: "Pushed stones slide until they hit something. Cover every target.",
        rules:
          "Push a stone up, down, left or right and it slides until it hits a wall or another stone. Cover every target to clear the stage. Fewer moves earn more stars.",
        tabs: {
          rules: {
            label: "Rules",
            title: "Slide until you stop",
            content:
              "1. Select a stone and a destination; it slides that way **until it hits a wall or another stone**. It can't stop halfway.\n" +
              "2. Cover every target (◎) with a stone to clear the stage.\n" +
              "3. Solve it in the [[par]] for 3 stars, or within 2 extra moves for 2.\n\n" +
              "::board first",
          },
        },
        glossary: {
          par: { term: "Par", body: "The fewest moves that solve the stage." },
        },
        tutorials: {
          basics: {
            title: "Slide a stone",
            steps: {
              slide: "Select the stone and push it right. It slides until it hits the wall.",
            },
            done: "Cleared! Look for a wall or a stone just past where you want to stop.",
          },
        },
        rejections: { ALREADY_SOLVED: "This stage is already solved. Pick the next one." },
        board: {
          moves: "{moves} moves (par {par})",
          solved: "Cleared!",
          next: "Next stage",
          undo: "Undo",
          reset: "Restart",
          stages: "Stages",
          tiers: { easy: "Easy", normal: "Normal", hard: "Hard" },
        },
      },
    },
    // ヘルプのうちコードで書くもの。局面は ctx.start()（席に座って開始した状態）。最初のステージが入っている。
    // 最初のステージの石は (1,1) = マス 6、的は (3,1) = マス 8（index = y * 幅 + x、幅 5）
    help: {
      diagrams: {
        first: { setup: (ctx) => ctx.start() },
      },
      tutorials: {
        basics: {
          setup: (ctx) => ctx.start(),
          steps: [
            {
              id: "slide",
              expect: (a) => a.type === "MOVE" && a.from === 6 && a.to === 8,
            },
          ],
        },
      },
    },
  },
});
