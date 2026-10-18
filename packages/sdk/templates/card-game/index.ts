// 拡張機能のエントリ。ルール（GameDefinition）と画面（ui）を 1 つにまとめて default export する。
// バックエンドはルールだけを使い、ui の board / sound は遅延ロードなので Vue を実行しない。
import { integerOption } from "@engine/sdk";
import { defineGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { ShedDeterminizer } from "./determinizer";
import {
  DEFAULT_HAND_SIZE,
  MAX_HAND_SIZE,
  MIN_HAND_SIZE,
  ShedRuleset,
  secretHand,
  type ShedCard,
} from "./rules";

/** ヘルプの図解の局面: あなた（"you"）の手札と場の札を決める */
const PILE_TOP: ShedCard = { color: "blue", rank: 4 };
const YOUR_HAND: ShedCard[] = [
  { color: "red", rank: 2 },
  { color: "blue", rank: 7 },
  { color: "yellow", rank: 4 },
];

export default defineGameExtension({
  // 小文字スネークケース。部屋・リプレイ・AI アダプタのキーになる
  type: "shed_template",
  // ルールのバージョン（semver）。状態・アクションの形や遷移を変えたら MAJOR を上げる
  version: "1.0.0",
  name: "Shedding",
  ruleset: ShedRuleset,
  // ルールの minPlayers（開始に要る人数）と state.players の席の数に合わせる
  minPlayers: 2,
  maxPlayers: 4,
  description: "場の札と色か数字が同じ札を出していき、最初に手札を無くした人が勝ち。",
  emoji: "🃏",
  rules:
    "場の札と色か数字が同じ札を 1 枚出します。出せなければ山札から 1 枚引きます。最初に手札を無くした人の勝ちです。",
  // 部屋作成時に選べるルール。部品で書くと部屋作成画面に入力欄が出る（文言は messages の options.<key>）。
  // default はルールが options を省いたときの値と同じにする（uge-ext check の createOptionDefaults が確かめる）
  createOptions: {
    handSize: integerOption(MIN_HAND_SIZE, MAX_HAND_SIZE, { default: DEFAULT_HAND_SIZE }),
  },
  // 見えない札を埋め直す決定化。AI とヒントが相手の手札を覗かずに読む
  determinizer: ShedDeterminizer,
  ui: {
    category: "Card Games",
    icon: () => import("./icon.svg"),
    board: vueBoard(() => import("./Board.vue")),
    sound: () => import("./sound"),
    // ロビー・ヘルプに出す文言（ロケールごと。en は必須）。盤面からは t("games.shed_template.xxx") で読める
    messages: {
      ja: {
        name: "手札出し（雛形）",
        description: "場の札と色か数字が同じ札を出していき、最初に手札を無くした人が勝ち。",
        rules:
          "場の札と色か数字が同じ札を 1 枚出します。出せなければ山札から 1 枚引きます。最初に手札を無くした人の勝ちです。",
        options: {
          handSize: { label: "配る枚数", hint: "最初の手札の枚数（既定は 5）" },
        },
        tabs: {
          rules: {
            label: "ルール",
            title: "色か数字を合わせて出す",
            content:
              "1. 自分の番に、場の一番上の札と**色か数字が同じ**札を 1 枚出します。\n" +
              "2. 出せる札が無ければ、山札から 1 枚引きます（引いた札はその番には出せません）。山札が尽きたら場の札を切り直します。\n" +
              "3. 最初に手札を無くした人の勝ちです。全員が続けてパスしたら、手札の少ない人の勝ちです。\n\n" +
              "::board match",
          },
          tips: {
            label: "コツ",
            title: "色を残しておこう",
            content:
              "同じ色を何枚も持っていると、[[color_change]]されても出し続けられます。数字の同じ札は色を変える切り札になります。",
          },
        },
        glossary: {
          color_change: {
            term: "色変え",
            body: "数字が同じ別の色の札を出して、場の色を変えること。",
          },
        },
        rejections: {
          NOT_IN_HAND: "その札は手札にありません。",
          DOES_NOT_MATCH: "場の札と色も数字も違います。",
        },
        // 盤面の文言。盤面からは t("games.shed_template.board.xxx") で読む
        board: {
          your_turn: "あなたの番です",
          their_turn: "{name} の番です",
          spectating: "観戦中",
          deck: "山札 {n} 枚",
          your_hand: "あなたの手札",
          cards: "{n} 枚",
          draw: "1 枚引く",
          pass: "パス",
          resign: "投了",
          last_play: "{name} が出しました",
          last_draw: "{name} が 1 枚引きました",
          last_pass: "{name} はパスしました",
          you: "あなた",
        },
      },
      en: {
        name: "Shedding (template)",
        description:
          "Play cards that match the pile by color or number; empty your hand first to win.",
        rules:
          "Play one card that matches the top of the pile by color or number. If you can't, draw a card. The first to empty their hand wins.",
        options: {
          handSize: { label: "Hand size", hint: "Cards dealt to each player (default 5)" },
        },
        tabs: {
          rules: {
            label: "Rules",
            title: "Match the color or the number",
            content:
              "1. On your turn, play one card that has the **same color or number** as the top of the pile.\n" +
              "2. If you can't, draw one card (you can't play it this turn). When the deck runs out, the pile is reshuffled.\n" +
              "3. The first to empty their hand wins. If everyone passes in a row, the fewest cards wins.\n\n" +
              "::board match",
          },
          tips: {
            label: "Tips",
            title: "Keep a color in reserve",
            content:
              "Holding several cards of one color keeps you going after a [[color_change]]. Cards with the same number let you change the color yourself.",
          },
        },
        glossary: {
          color_change: {
            term: "Color change",
            body: "Playing a card of a different color with the same number, which changes the pile's color.",
          },
        },
        rejections: {
          NOT_IN_HAND: "That card is not in your hand.",
          DOES_NOT_MATCH: "It matches neither the color nor the number of the pile.",
        },
        board: {
          your_turn: "Your turn",
          their_turn: "{name}'s turn",
          spectating: "Spectating",
          deck: "Deck: {n}",
          your_hand: "Your hand",
          cards: "{n} cards",
          draw: "Draw",
          pass: "Pass",
          resign: "Resign",
          last_play: "{name} played",
          last_draw: "{name} drew a card",
          last_pass: "{name} passed",
          you: "You",
        },
      },
    },
    // ヘルプのうちコードで書くもの。局面は ctx.start()（全席が着席して開始した状態）を書き換えて作る。
    // あなた（盤面の閲覧者）は "you" で、手番の最初。`uge-ext check` が図解のヒントが合法かを確かめる
    help: {
      // 盤面が props.hint（おすすめの手）を描く（Board.vue）。ヒントは決定化で相手の手札を埋めて読む
      hints: true,
      diagrams: {
        match: {
          setup: (ctx) => {
            const state = ctx.start();
            return {
              ...state,
              hands: { ...state.hands, you: secretHand(YOUR_HAND, "you") },
              handCounts: { ...state.handCounts, you: YOUR_HAND.length },
              pile: [PILE_TOP],
            };
          },
          hint: { type: "PLAY", color: "yellow", rank: 4 },
        },
      },
    },
  },
});
