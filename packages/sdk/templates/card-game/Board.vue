<!--
  盤面コンポーネント。ホスト（対局画面・リプレイ画面）が GameBoardProps を渡し、`action` イベントを受け取る。
  props.state は閲覧者の視点でマスク済み: 自分の手札は中身の配列、相手の手札・山札は "?"（枚数は handCounts / deckCount）。
  「自分は誰か・何ができるか」は useGameSession に任せ、ルール判定（出せる札か）をここに書かない。
-->
<template>
  <div class="shed-board">
    <p class="shed-status">{{ statusText }}</p>

    <ul class="shed-players">
      <li
        v-for="playerId in state.flow.playOrder"
        :key="playerId"
        :class="{ 'shed-active': state.activePlayers?.includes(playerId) }"
      >
        <span class="shed-name">{{ nameOf(playerId) }}</span>
        <span>{{
          t("games.shed_template.board.cards", { n: state.handCounts[playerId] ?? 0 })
        }}</span>
      </li>
    </ul>

    <div class="shed-table">
      <div
        class="shed-card shed-back"
        :aria-label="t('games.shed_template.board.deck', { n: state.deckCount })"
      >
        {{ state.deckCount }}
      </div>
      <div v-if="top" class="shed-card" :class="`shed-${top.color}`">{{ top.rank }}</div>
    </div>
    <p v-if="lastMoveText" class="shed-last">{{ lastMoveText }}</p>

    <template v-if="isPlayer">
      <p class="shed-label">{{ t("games.shed_template.board.your_hand") }}</p>
      <div class="shed-hand">
        <button
          v-for="card in myHand"
          :key="`${card.color}-${card.rank}`"
          type="button"
          class="shed-card"
          :class="[`shed-${card.color}`, { 'shed-hint': isHint(isPlayOf(card)) }]"
          :disabled="!can(isPlayOf(card))"
          :aria-label="`${card.color} ${card.rank}`"
          @click="send({ type: 'PLAY', color: card.color, rank: card.rank })"
        >
          {{ card.rank }}
        </button>
      </div>
      <div class="shed-actions">
        <button
          v-if="can((a) => a.type === 'DRAW')"
          type="button"
          :class="{ 'shed-hint': isHint((a) => a.type === 'DRAW') }"
          @click="send({ type: 'DRAW' })"
        >
          {{ t("games.shed_template.board.draw") }}
        </button>
        <button v-if="can((a) => a.type === 'PASS')" type="button" @click="send({ type: 'PASS' })">
          {{ t("games.shed_template.board.pass") }}
        </button>
        <button type="button" :disabled="!isPlaying" @click="send({ type: 'RESIGN' })">
          {{ t("games.shed_template.board.resign") }}
        </button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useGameSession, type GameBoardEmits, type GameBoardProps } from "@engine/sdk/vue";
import {
  ShedRuleset,
  handOf,
  topCard,
  type ShedAction,
  type ShedCard,
  type ShedState,
} from "./rules";

const props = defineProps<GameBoardProps<ShedState>>();
const emit = defineEmits<GameBoardEmits<ShedAction>>();
const { t } = useI18n();

const { isPlayer, isPlaying, isMyTurn, can, send, isHint } = useGameSession(
  props,
  emit,
  ShedRuleset,
);

const state = computed(() => props.state);
const top = computed(() => topCard(props.state));
// 自分の手札（マスク済みの状態でも読める handOf を使う）
const myHand = computed(() => handOf(props.state, props.myPlayerId ?? ""));

const isPlayOf = (card: ShedCard) => (a: ShedAction) =>
  a.type === "PLAY" && a.color === card.color && a.rank === card.rank;

// 自分は「あなた」、ほかの人はユーザー名（playerId）で出す
const nameOf = (playerId: string) =>
  playerId === props.myPlayerId ? t("games.shed_template.board.you") : playerId;

const statusText = computed(() => {
  const s = props.state;
  if (s.status === "FINISHED") return s.message ?? "";
  if (isMyTurn.value) return t("games.shed_template.board.your_turn");
  if (!isPlayer.value) return t("games.shed_template.board.spectating");
  const current = s.flow.currentPlayer;
  return t("games.shed_template.board.their_turn", { name: current ? nameOf(current) : "" });
});

const lastMoveText = computed(() => {
  const last = props.state.lastMove;
  if (!last) return "";
  const name = nameOf(last.playerId);
  if (last.type === "PLAY") return t("games.shed_template.board.last_play", { name });
  if (last.type === "DRAW") return t("games.shed_template.board.last_draw", { name });
  return t("games.shed_template.board.last_pass", { name });
});
</script>

<style scoped>
.shed-board {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  padding: 1rem;
}
.shed-players {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.shed-players li {
  display: flex;
  gap: 0.5rem;
  padding: 0.25rem 0.75rem;
  border: 1px solid currentColor;
  border-radius: 999px;
  opacity: 0.7;
}
.shed-players li.shed-active {
  opacity: 1;
  font-weight: 700;
}
.shed-table,
.shed-hand {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
}
.shed-card {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 3rem;
  height: 4.25rem;
  border: none;
  border-radius: 0.5rem;
  color: #fff;
  font-size: 1.25rem;
  font-weight: 700;
  cursor: pointer;
}
.shed-card:disabled {
  opacity: 0.45;
  cursor: default;
}
.shed-back {
  background: repeating-linear-gradient(45deg, #475569 0 6px, #334155 6px 12px);
}
.shed-red {
  background: #dc2626;
}
.shed-green {
  background: #16a34a;
}
.shed-blue {
  background: #2563eb;
}
.shed-yellow {
  background: #ca8a04;
}
.shed-hint {
  box-shadow: 0 0 0 3px #f59e0b;
}
.shed-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.shed-actions button {
  padding: 0.5rem 1rem;
  border-radius: 0.5rem;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.shed-actions button:disabled {
  opacity: 0.4;
  cursor: default;
}
.shed-last,
.shed-label {
  margin: 0;
  opacity: 0.8;
}
</style>
