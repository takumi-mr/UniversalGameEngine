// 拡張機能のエントリ。ルール（GameDefinition）と画面（ui）を 1 つにまとめて default export する。
// サーバーもこのファイルを読むので、トップレベルで Vue を import しない（盤面は vueBoard の遅延ロード）。
import { integerOption } from "@takumi-mr/uge-sdk";
import { defineGameExtension, vueBoard } from "@takumi-mr/uge-sdk/ui/GameUI";
import { BidAndPickRuleset, DEFAULT_HAND_SIZE, MAX_HAND_SIZE, MIN_HAND_SIZE } from "./rules";

export default defineGameExtension({
  // 小文字スネークケース。部屋・リプレイのキーになる
  type: "bid_and_pick",
  // ルールのバージョン（semver）。状態・アクションの形や遷移を変えたら MAJOR を上げる
  version: "1.0.0",
  name: "Bid & Pick",
  ruleset: BidAndPickRuleset,
  // ヘルパーは全席がそろうと開始する（defineFlowRuleset の minPlayers の既定）。人数はそれと合わせる
  minPlayers: 2,
  maxPlayers: 2,
  description: "Bid a card in secret; the higher bid picks one of two prizes.",
  emoji: "🃏",
  rules:
    "Each round two prizes are revealed and both players bid a card face down. " +
    "The higher bid picks one prize and the other player gets the rest. Most points after all rounds wins.",
  // 部屋作成時に選べるルール。部品で書くと部屋作成画面に入力欄が出る（文言は messages の options.<key>）。
  // default はルールセットが options を省いたときの値と同じにする（uge-ext check の createOptionDefaults が確かめる）
  createOptions: {
    handSize: integerOption(MIN_HAND_SIZE, MAX_HAND_SIZE, { default: DEFAULT_HAND_SIZE }),
  },
  ui: {
    category: "Card Games",
    icon: () => import("./icon.svg"),
    board: vueBoard(() => import("./Board.vue")),
    // ロビー・ヘルプに出す文言と、盤面の文言（ロケールごと。en は必須）。
    // ホストが games.bid_and_pick の下に取り込むので、盤面からは t("games.bid_and_pick.xxx") で読める
    messages: {
      ja: {
        name: "せり取り",
        description: "伏せた札で入札し、勝った人が 2 枚の賞品から 1 枚を選ぶ。",
        rules:
          "毎ラウンド、賞品が 2 枚めくられます。2 人は手札から 1 枚を伏せて同時に出し、大きい数字を出した人が賞品を 1 枚選びます。" +
          "残りの 1 枚は相手のものです。同じ数字なら賞品は 2 枚とも捨てられます。手札がなくなったとき、賞品の合計が多い人の勝ちです。",
        options: {
          handSize: {
            label: "手札の枚数",
            hint: "1〜この数の札を持ち、同じ数だけラウンドを遊ぶ（既定は 5）",
          },
        },
        tabs: {
          rules: {
            label: "ルール",
            title: "伏せて出して、選んで取る",
            content:
              "1. 2 人とも **1〜N** の数字札を持ちます（N は部屋の設定。既定は 5）。\n" +
              "2. **入札**: 賞品が 2 枚めくられます。手札から 1 枚を選んで伏せて出します。2 人とも出すと札が開きます。\n" +
              "3. **選択**: 大きい数字を出した人が賞品を 1 枚選び、残りは相手のものです。同じ数字なら賞品は 2 枚とも捨てます。\n" +
              "4. 出した札は戻りません。手札がなくなったら、取った賞品の合計が多い人の勝ちです。",
          },
          tips: {
            label: "コツ",
            title: "大きな札の使いどころ",
            content:
              "勝っても、選べるのは 2 枚のうちの 1 枚だけです。賞品の差が小さいラウンドは[[cheap_bid]]で譲り、大きい札は差の大きいラウンドに取っておきましょう。",
          },
        },
        glossary: {
          cheap_bid: {
            term: "捨て札の入札",
            body: "小さい札で入札して、わざと負けること。負けても残りの賞品は手に入るので、損は思ったより小さい。",
          },
        },
        board: {
          round: "ラウンド {round} / {total}",
          phase_bid: "入札: 手札から 1 枚を伏せて出してください",
          phase_bid_waiting: "相手の入札を待っています",
          phase_pick: "あなたの勝ち！ 賞品を 1 枚選んでください",
          phase_pick_waiting: "相手が賞品を選んでいます",
          spectating: "観戦中",
          prizes: "賞品",
          your_hand: "あなたの手札",
          their_hand: "相手の手札",
          bid_hidden: "入札済み",
          bid_none: "まだ",
          score: "{points} 点",
          last_round: "前のラウンド: {a} 対 {b}",
          last_tie: "同じ数字 — 賞品は捨てられました",
          last_picked: "{name} が {card} を取りました",
          you_win: "あなたの勝ち！",
          you_lose: "あなたの負け",
          draw: "引き分け",
          winner: "{name} の勝ち",
          resign: "投了",
          you: "あなた",
          opponent: "相手",
        },
      },
      en: {
        name: "Bid & Pick",
        description: "Bid a card in secret; the higher bid picks one of two prizes.",
        rules:
          "Each round two prizes are revealed and both players bid a card face down at the same time. " +
          "The higher bid picks one prize and the other player gets the rest. On a tie both prizes are discarded. " +
          "When the hands run out, the higher total of prizes wins.",
        options: {
          handSize: {
            label: "Hand size",
            hint: "Hold cards 1 to this number and play that many rounds (default 5)",
          },
        },
        tabs: {
          rules: {
            label: "Rules",
            title: "Bid in secret, then pick",
            content:
              "1. Both players hold number cards **1 to N** (set when the room is created; 5 by default).\n" +
              "2. **Bid**: two prizes are revealed. Choose a card from your hand and play it face down. Both cards are revealed once both have bid.\n" +
              "3. **Pick**: the higher bid picks one prize; the other player gets the rest. On a tie both prizes are discarded.\n" +
              "4. Bid cards are gone for good. When the hands run out, the higher total of prizes wins.",
          },
          tips: {
            label: "Tips",
            title: "When to spend a big card",
            content:
              "Winning only lets you choose one of the two prizes. When the prizes are close, give the round away with a [[cheap_bid]] and save your big cards for rounds with a large gap.",
          },
        },
        glossary: {
          cheap_bid: {
            term: "Cheap bid",
            body: "Bidding a low card to lose on purpose. You still get the leftover prize, so the loss is smaller than it looks.",
          },
        },
        board: {
          round: "Round {round} / {total}",
          phase_bid: "Bid: play a card from your hand face down",
          phase_bid_waiting: "Waiting for your opponent's bid",
          phase_pick: "You won the bid! Pick a prize",
          phase_pick_waiting: "Your opponent is picking a prize",
          spectating: "Spectating",
          prizes: "Prizes",
          your_hand: "Your hand",
          their_hand: "Opponent's hand",
          bid_hidden: "Bid placed",
          bid_none: "Not yet",
          score: "{points} pts",
          last_round: "Last round: {a} vs {b}",
          last_tie: "Tie — both prizes discarded",
          last_picked: "{name} took {card}",
          you_win: "You win!",
          you_lose: "You lose",
          draw: "Draw",
          winner: "{name} wins",
          resign: "Resign",
          you: "You",
          opponent: "Opponent",
        },
      },
    },
  },
});
