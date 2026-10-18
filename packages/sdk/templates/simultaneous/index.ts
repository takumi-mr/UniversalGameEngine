// 拡張機能のエントリ。ルール（GameDefinition）と画面（ui）を 1 つにまとめて default export する。
// バックエンドはルールだけを使い、ui の board / sound は遅延ロードなので Vue を実行しない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { UniqueDeterminizer } from "./determinizer";
import { DEFAULT_HAND_SIZE, MAX_HAND_SIZE, MIN_HAND_SIZE, UniqueRuleset } from "./rules";

export default defineGameExtension({
  // 小文字スネークケース。部屋・リプレイのキーになる
  type: "unique_template",
  // ルールのバージョン（semver）。状態・アクションの形や遷移を変えたら MAJOR を上げる
  version: "1.0.0",
  name: "Highest Unique",
  ruleset: UniqueRuleset,
  // ルールの minPlayers（開始に要る人数）と state.players の席の数に合わせる
  minPlayers: 2,
  maxPlayers: 4,
  description: "全員が同時に札を伏せて出し、誰とも重ならなかった一番大きい数が 1 点。",
  emoji: "🤫",
  rules:
    "毎ラウンド、全員が手札から 1 枚を伏せて同時に出します。他の誰とも重ならなかった数のうち、一番大きい数を出した人が 1 点です。札が尽きたら点の多い人の勝ちです。",
  // 部屋作成時に選べるルール。部品で書くと部屋作成画面に入力欄が出る（文言は messages の options.<key>）。
  // default はルールが options を省いたときの値と同じにする（uge-ext check の createOptionDefaults が確かめる）
  createOptions: {
    handSize: integerOption(MIN_HAND_SIZE, MAX_HAND_SIZE, { default: DEFAULT_HAND_SIZE }),
  },
  // 相手の伏せた札を埋め直す決定化。AI とヒントが相手の札を覗かずに読む
  determinizer: UniqueDeterminizer,
  ui: {
    category: "Card Games",
    icon: () => import("./icon.svg"),
    board: vueBoard(() => import("./Board.vue")),
    sound: () => import("./sound"),
    // ロビー・ヘルプに出す文言（ロケールごと。en は必須）。盤面からは t("games.unique_template.xxx") で読める
    messages: {
      ja: {
        name: "ユニーク最大（雛形）",
        description: "全員が同時に札を伏せて出し、誰とも重ならなかった一番大きい数が 1 点。",
        rules:
          "毎ラウンド、全員が手札から 1 枚を伏せて同時に出します。他の誰とも重ならなかった数のうち、一番大きい数を出した人が 1 点です。札が尽きたら点の多い人の勝ちです。",
        options: {
          handSize: {
            label: "手札の枚数",
            hint: "1〜この数の札を持ち、同じ数だけラウンドを遊ぶ（既定は 5）",
          },
        },
        tabs: {
          rules: {
            label: "ルール",
            title: "重ならない一番大きい数",
            content:
              "1. 全員が **1〜N** の札を持ちます（N は部屋の設定。既定は 5）。\n" +
              "2. 毎ラウンド、手札から 1 枚を**伏せて**出します。全員がそろうと一斉に開きます。\n" +
              "3. 他の誰とも重ならなかった数のうち、一番大きい数を出した人が 1 点です。重ならない数が無ければ誰も取れません。\n" +
              "4. 出した札は戻りません。札が尽きたら点の多い人の勝ちです。",
          },
          tips: {
            label: "コツ",
            title: "大きい数は重なりやすい",
            content:
              "みんなが大きい数を出すと重なって消えます。[[undercut]]で、重なった大きい数の下をすり抜けましょう。",
          },
        },
        glossary: {
          undercut: {
            term: "すり抜け",
            body: "大きい数どうしが重なって消えるのを見越して、少し小さい数で点を取ること。",
          },
        },
        // 盤面の文言。盤面からは t("games.unique_template.board.xxx") で読む
        board: {
          round: "ラウンド {round} / {total}",
          choose: "札を 1 枚選んで伏せてください",
          waiting: "ほかの人を待っています",
          spectating: "観戦中",
          picked: "出した",
          not_yet: "考え中",
          your_pick: "伏せた札: {card}",
          points: "{n} 点",
          last_round: "前のラウンド",
          last_winner: "{name} が 1 点",
          last_none: "重ならない数が無く、誰も取れませんでした",
          resign: "投了",
          you: "あなた",
        },
      },
      en: {
        name: "Highest Unique (template)",
        description:
          "Everyone plays a card face down at once; the highest number nobody else played scores.",
        rules:
          "Each round everyone plays one card face down at the same time. Whoever played the highest number that no one else played scores 1 point. When the cards run out, the most points wins.",
        options: {
          handSize: {
            label: "Hand size",
            hint: "Hold cards 1 to this number and play that many rounds (default 5)",
          },
        },
        tabs: {
          rules: {
            label: "Rules",
            title: "The highest unique number",
            content:
              "1. Everyone holds cards **1 to N** (set when the room is created; 5 by default).\n" +
              "2. Each round, play one card **face down**. When everyone has played, the cards are revealed.\n" +
              "3. Whoever played the highest number that nobody else played scores 1 point. If every number is shared, nobody scores.\n" +
              "4. Played cards are gone. When the cards run out, the most points wins.",
          },
          tips: {
            label: "Tips",
            title: "Big numbers collide",
            content:
              "When everyone plays big numbers they cancel out. [[undercut]] them with a slightly smaller number.",
          },
        },
        glossary: {
          undercut: {
            term: "Undercut",
            body: "Scoring with a slightly smaller number, expecting the big numbers to collide and cancel.",
          },
        },
        board: {
          round: "Round {round} / {total}",
          choose: "Choose a card to play face down",
          waiting: "Waiting for the others",
          spectating: "Spectating",
          picked: "played",
          not_yet: "thinking",
          your_pick: "Your card: {card}",
          points: "{n} pts",
          last_round: "Last round",
          last_winner: "{name} scores",
          last_none: "Every number was shared; nobody scores",
          resign: "Resign",
          you: "You",
        },
      },
    },
    // 盤面が props.hint（おすすめの札）を描く（Board.vue）。ヒントは決定化で相手の伏せた札を埋めて読む
    help: { hints: true },
  },
});
