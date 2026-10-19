<!--
  せり取りの盤面。ホスト（対局画面・リプレイ画面）が GameBoardProps を渡し、`action` イベントを受け取る。
  「自分は誰か・どの札を出せるか・どの賞品を選べるか」は useGameSession（合法手）に任せ、ルール判定をここに書かない。
  今どのフェーズか（入札 / 選択）は、ヘルパーが状態に持つ flow.phase で分かる。
-->
<template>
  <div class="bp">
    <p class="bp-round">
      {{ t("games.bid_and_pick.board.round", { round: shownRound, total: state.handSize }) }}
    </p>
    <p class="bp-status" :class="{ 'bp-status--mine': isMyTurn }">{{ statusText }}</p>

    <!-- 相手（観戦者には席 2） -->
    <section class="bp-side">
      <header class="bp-side-head">
        <span>{{ nameOf(top) }}</span>
        <span class="bp-score">{{
          t("games.bid_and_pick.board.score", { points: scoreOf(state, top) })
        }}</span>
        <span v-if="isBidding" class="bp-bid-flag" :class="{ 'bp-bid-flag--done': hasBid(top) }">
          {{
            hasBid(top)
              ? t("games.bid_and_pick.board.bid_hidden")
              : t("games.bid_and_pick.board.bid_none")
          }}
        </span>
      </header>
      <div class="bp-hand bp-hand--small">
        <span v-for="card in state.hands[top]" :key="card" class="bp-card bp-card--small">{{
          card
        }}</span>
      </div>
    </section>

    <!-- 賞品（選択フェーズで、入札に勝った人だけが押せる） -->
    <section class="bp-prizes">
      <h3>{{ t("games.bid_and_pick.board.prizes") }}</h3>
      <div class="bp-prize-row">
        <button
          v-for="(prize, index) in state.offer"
          :key="`${state.round}-${index}`"
          type="button"
          class="bp-card bp-card--prize"
          :class="{ 'bp-card--playable': canPick(index) }"
          :disabled="!canPick(index)"
          :data-prize="index"
          @click="send({ type: 'PICK', index })"
        >
          {{ prize }}
        </button>
      </div>
      <p v-if="lastRoundText" class="bp-last">{{ lastRoundText }}</p>
    </section>

    <!-- 自分（観戦者には席 1） -->
    <section class="bp-side">
      <header class="bp-side-head">
        <span>{{ nameOf(bottom) }}</span>
        <span class="bp-score">{{
          t("games.bid_and_pick.board.score", { points: scoreOf(state, bottom) })
        }}</span>
        <span v-if="isBidding" class="bp-bid-flag" :class="{ 'bp-bid-flag--done': hasBid(bottom) }">
          {{
            hasBid(bottom)
              ? t("games.bid_and_pick.board.bid_hidden")
              : t("games.bid_and_pick.board.bid_none")
          }}
        </span>
      </header>
      <div class="bp-hand">
        <button
          v-for="card in state.hands[bottom]"
          :key="card"
          type="button"
          class="bp-card"
          :class="{ 'bp-card--playable': canBid(card), 'bp-card--chosen': myBid === card }"
          :disabled="!canBid(card)"
          :data-card="card"
          @click="send({ type: 'BID', card })"
        >
          {{ card }}
        </button>
      </div>
    </section>

    <button
      v-if="isPlayer && isPlaying"
      type="button"
      class="bp-resign"
      @click="send({ type: 'RESIGN' })"
    >
      {{ t("games.bid_and_pick.board.resign") }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import {
  revealed,
  useGameSession,
  type GameBoardEmits,
  type GameBoardProps,
} from "@takumi-mr/uge-sdk/vue";
import {
  BidAndPickRuleset,
  other,
  scoreOf,
  type BidAndPickAction,
  type BidAndPickState,
  type Seat,
} from "./rules";

const props = defineProps<GameBoardProps<BidAndPickState>>();
const emit = defineEmits<GameBoardEmits<BidAndPickAction>>();
const { t } = useI18n();

const { isPlayer, isPlaying, isMyTurn, myRole, can, send } = useGameSession(
  props,
  emit,
  BidAndPickRuleset,
);

const state = computed(() => props.state);
const mySeat = computed(() => (myRole.value === "1" || myRole.value === "2" ? myRole.value : null));
// 自分の席を下に。観戦者は席 1 を下に出す
const bottom = computed<Seat>(() => mySeat.value ?? "1");
const top = computed<Seat>(() => other(bottom.value));

const nameOf = (seat: Seat) =>
  seat === mySeat.value
    ? t("games.bid_and_pick.board.you")
    : (props.state.players?.[seat] ?? t("games.bid_and_pick.board.opponent"));

// 伏せた札は Secret。サーバーは本人にだけ中身を送る（相手には "?"）
const hasBid = (seat: Seat) => props.state.bids[seat] !== undefined;
const myBid = computed(() => {
  const seat = mySeat.value;
  const bid = seat ? revealed(props.state.bids[seat]) : undefined;
  return typeof bid === "number" ? bid : undefined;
});

// 入札したかの目印は入札フェーズの間だけ出す
const isBidding = computed(() => isPlaying.value && props.state.flow.phase === "bid");

// 押せるかは合法手から判定する（フェーズ・手番・手札はルールセットが決める）
const canBid = (card: number) => can((a) => a.type === "BID" && a.card === card);
const canPick = (index: number) => can((a) => a.type === "PICK" && a.index === index);

// 終局後は最後のラウンドを出す（round は次のラウンドを指している）
const shownRound = computed(() => Math.min(props.state.round, props.state.handSize));

const lastRoundText = computed(() => {
  const last = props.state.lastRound;
  if (!last) return "";
  const vs = t("games.bid_and_pick.board.last_round", {
    a: last.bids[bottom.value],
    b: last.bids[top.value],
  });
  if (!last.winner) return `${vs} — ${t("games.bid_and_pick.board.last_tie")}`;
  if (last.picked === undefined) return vs;
  return `${vs} — ${t("games.bid_and_pick.board.last_picked", { name: nameOf(last.winner), card: last.picked })}`;
});

const statusText = computed(() => {
  const s = props.state;
  if (s.status === "FINISHED") {
    const winner = s.resigned ? other(s.resigned) : undefined;
    const [a, b] = [scoreOf(s, "1"), scoreOf(s, "2")];
    const winnerSeat: Seat | undefined = winner ?? (a === b ? undefined : a > b ? "1" : "2");
    if (!winnerSeat) return t("games.bid_and_pick.board.draw");
    if (mySeat.value) {
      return mySeat.value === winnerSeat
        ? t("games.bid_and_pick.board.you_win")
        : t("games.bid_and_pick.board.you_lose");
    }
    return t("games.bid_and_pick.board.winner", { name: s.players?.[winnerSeat] ?? winnerSeat });
  }
  if (!isPlayer.value) return t("games.bid_and_pick.board.spectating");
  const phase = s.flow.phase;
  if (phase === "pick") {
    return isMyTurn.value
      ? t("games.bid_and_pick.board.phase_pick")
      : t("games.bid_and_pick.board.phase_pick_waiting");
  }
  return isMyTurn.value
    ? t("games.bid_and_pick.board.phase_bid")
    : t("games.bid_and_pick.board.phase_bid_waiting");
});
</script>

<style scoped>
.bp {
  --bp-card: min(14vw, 64px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  /* 上はホストが出す「あなたの番です」の表示と重ならないように空ける */
  padding: 5.5rem 1rem 1rem;
}
.bp-round {
  margin: 0;
  font-size: 0.9rem;
  opacity: 0.7;
}
.bp-status {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 600;
  min-height: 1.75rem;
  text-align: center;
}
.bp-status--mine {
  color: #2563eb;
}
.bp-side {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
}
.bp-side-head {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  font-weight: 600;
}
.bp-score {
  font-variant-numeric: tabular-nums;
}
.bp-bid-flag {
  padding: 0.1rem 0.5rem;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 500;
  background: rgba(127, 127, 127, 0.15);
}
.bp-bid-flag--done {
  background: #16a34a;
  color: #fff;
}
.bp-hand {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
}
.bp-card {
  display: grid;
  place-items: center;
  width: var(--bp-card);
  height: calc(var(--bp-card) * 1.4);
  border: 2px solid #334155;
  border-radius: 10px;
  background: #f8fafc;
  color: #0f172a;
  font-size: 1.5rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  cursor: default;
  transition:
    transform 0.15s,
    box-shadow 0.15s;
}
.bp-card--small {
  width: calc(var(--bp-card) * 0.6);
  height: calc(var(--bp-card) * 0.84);
  font-size: 1rem;
  opacity: 0.8;
}
.bp-card--prize {
  background: linear-gradient(160deg, #fde68a, #f59e0b);
  border-color: #b45309;
}
.bp-card--playable {
  cursor: pointer;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.45);
}
.bp-card--playable:hover {
  transform: translateY(-6px);
}
.bp-card--chosen {
  background: #1e3a8a;
  color: #fff;
  transform: translateY(-10px);
}
.bp-card:disabled:not(.bp-card--chosen):not(.bp-card--prize) {
  opacity: 0.55;
}
.bp-prizes {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
}
.bp-prizes h3 {
  margin: 0;
  font-size: 0.9rem;
  font-weight: 600;
  opacity: 0.7;
}
.bp-prize-row {
  display: flex;
  gap: 1rem;
  min-height: calc(var(--bp-card) * 1.4);
}
.bp-last {
  margin: 0;
  font-size: 0.9rem;
  opacity: 0.8;
}
.bp-resign {
  padding: 0.4rem 1rem;
  border: 1px solid currentColor;
  border-radius: 0.5rem;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.7;
}
.bp-resign:hover {
  opacity: 1;
}
</style>
