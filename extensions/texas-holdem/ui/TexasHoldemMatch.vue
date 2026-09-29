<template>
  <div class="holdem-match">
    <TexasHoldem :state="hand" :my-player-id="myPlayerId" @action="emit('action', $event)" />

    <!-- トーナメントの状況（ハンド数、ブラインド、ハンド開始時のチップ順位。ハンド中の増減は卓の席に出る） -->
    <div class="match-hud">
      <div v-if="state.handNumber > 0" class="hud-title">
        {{
          state.settings.maxHands > 0
            ? $t("games.texas_holdem_match.hud.handOf", {
                n: state.handNumber,
                max: state.settings.maxHands,
              })
            : $t("games.texas_holdem_match.hud.hand", { n: state.handNumber })
        }}
      </div>
      <div class="hud-blinds">
        {{
          $t("games.texas_holdem_match.hud.blinds", { sb: state.smallBlind, bb: state.bigBlind })
        }}
      </div>
      <ol class="ranking">
        <li
          v-for="id in state.ranking"
          :key="id"
          :class="{ me: id === myPlayerId, out: state.eliminated.includes(id) }"
        >
          <span class="name">{{ id }}</span>
          <span class="chips">
            {{
              state.eliminated.includes(id)
                ? $t("games.texas_holdem_match.eliminated")
                : `🪙 ${state.chips[id] ?? 0}`
            }}
          </span>
        </li>
      </ol>
    </div>

    <!-- 直前のハンドの結果（次のハンドと同時に届くので、閉じるまで表示する） -->
    <div v-if="shownHand" class="result-overlay" @click="dismissedHand = shownHand.handNumber">
      <div class="result-card">
        <h3>{{ $t("games.texas_holdem_match.handResult", { n: shownHand.handNumber }) }}</h3>
        <p class="winner">
          {{
            shownHand.result.reason === "FOLD"
              ? $t("games.texas_holdem_match.wonByFold", { id: shownHand.result.winnerIds[0] })
              : $t("games.texas_holdem_match.wonAtShowdown", {
                  ids: shownHand.result.winnerIds.join(", "),
                })
          }}
        </p>
        <div v-if="shownHand.communityCards.length" class="cards board">
          <span
            v-for="c in shownHand.communityCards"
            :key="c"
            class="card"
            :class="{ red: isRed(c) }"
            >{{ cardLabel(c) }}</span
          >
        </div>
        <ul class="showdown">
          <li v-for="entry in shownHand.result.showdown ?? []" :key="entry.playerId">
            <span class="name">{{ entry.playerId }}</span>
            <span class="cards">
              <span
                v-for="c in shownHand.revealedHands[entry.playerId] ?? []"
                :key="c"
                class="card"
                :class="{ red: isRed(c) }"
                >{{ cardLabel(c) }}</span
              >
            </span>
            <span class="hand-name">{{ entry.handName }}</span>
          </li>
        </ul>
        <ul class="payouts">
          <li v-for="(amount, id) in shownHand.result.payouts" :key="id">{{ id }} +{{ amount }}</li>
        </ul>
        <p v-if="shownHand.eliminated.length" class="busted">
          {{ $t("games.texas_holdem_match.bustedOut", { ids: shownHand.eliminated.join(", ") }) }}
        </p>
        <div class="hint">{{ $t("games.texas_holdem_match.tapToClose") }}</div>
      </div>
    </div>

    <!-- トーナメント終了 -->
    <div v-if="state.status === 'FINISHED'" class="result-overlay final">
      <div class="result-card">
        <h2>{{ $t("games.texas_holdem_match.final") }}</h2>
        <ol class="final-ranking">
          <li v-for="id in state.ranking" :key="id" :class="{ me: id === myPlayerId }">
            <span class="name">{{ id }}</span>
            <span>🪙 {{ state.chips[id] ?? 0 }}</span>
          </li>
        </ol>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { TexasHoldemState } from "@engine/ext-texas-holdem/rules/TexasHoldemRuleset";
import type {
  TexasHoldemMatchAction,
  TexasHoldemMatchState,
} from "@engine/ext-texas-holdem/rules/TexasHoldemMatchRuleset";
import TexasHoldem from "@engine/ext-texas-holdem/ui/TexasHoldem.vue";

// チップ持ち越しのトーナメント。進行中のハンド（state.hand）を TexasHoldem にそのまま渡し、
// 盤面からのアクション（FOLD / CHECK / CALL / RAISE）は試合のアクションとしてそのまま送る
const props = defineProps<{
  state: TexasHoldemMatchState;
  myPlayerId?: string;
}>();

const emit = defineEmits<{ (e: "action", action: TexasHoldemMatchAction): void }>();

// 開始前は試合の席を見せる（ハンドのプレースホルダは空席のまま）
const hand = computed<TexasHoldemState>(() =>
  props.state.status === "WAITING"
    ? { ...props.state.hand, players: props.state.players }
    : props.state.hand,
);

// 最後のハンドの結果は終了表示の裏に隠れるので、終了後は出さない
const dismissedHand = ref(0);
const shownHand = computed(() => {
  const last = props.state.lastHand;
  if (!last || props.state.status === "FINISHED") return undefined;
  return dismissedHand.value === last.handNumber ? undefined : last;
});

const SUIT_SYMBOLS: Record<string, string> = { H: "♥", D: "♦", C: "♣", S: "♠" };
const cardLabel = (c: string) => `${c[0] === "T" ? "10" : c[0]}${SUIT_SYMBOLS[c[1] ?? ""] ?? ""}`;
const isRed = (c: string) => c[1] === "H" || c[1] === "D";
</script>

<style scoped>
.holdem-match {
  position: relative;
  width: 100%;
  height: 100%;
}

.match-hud {
  position: absolute;
  z-index: 5;
  top: 12px;
  left: 12px;
  background: rgba(0, 0, 0, 0.6);
  color: #eee;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 0.8rem;
  pointer-events: none;
}

.hud-title {
  font-weight: bold;
}

.hud-blinds {
  opacity: 0.8;
  margin-bottom: 4px;
}

.ranking,
.final-ranking {
  margin: 0;
  padding-left: 1.4em;
}

.ranking li,
.final-ranking li {
  display: flex;
  gap: 12px;
  justify-content: space-between;
}

.ranking li.me,
.final-ranking li.me {
  color: #ffd54f;
  font-weight: bold;
}

.ranking li.out {
  opacity: 0.5;
}

.result-overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  cursor: pointer;
}

.result-overlay.final {
  z-index: 30;
  cursor: default;
  background: rgba(0, 0, 0, 0.65);
}

.result-card {
  background: #1e1e24;
  color: #f5f5f5;
  border-radius: 12px;
  padding: 20px 28px;
  min-width: 280px;
  max-width: 90%;
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.6);
  text-align: center;
}

.result-card h2,
.result-card h3 {
  margin: 0 0 8px;
}

.winner {
  font-size: 1.1rem;
  color: #ffd54f;
  margin: 0 0 8px;
}

.cards {
  display: inline-flex;
  gap: 4px;
}

.cards.board {
  margin-bottom: 8px;
}

.card {
  background: #fafafa;
  color: #222;
  border-radius: 4px;
  padding: 2px 5px;
  font-weight: bold;
  font-size: 0.9rem;
}

.card.red {
  color: #d32f2f;
}

.showdown,
.payouts {
  margin: 0 0 6px;
  padding: 0;
  list-style: none;
}

.showdown li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 2px 0;
}

.hand-name {
  opacity: 0.85;
  font-size: 0.85rem;
}

.payouts li {
  color: #81c784;
}

.busted {
  color: #ef9a9a;
  margin: 4px 0 0;
}

.hint {
  margin-top: 10px;
  font-size: 0.75rem;
  opacity: 0.6;
}
</style>
