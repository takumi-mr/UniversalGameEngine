<!--
  盤面コンポーネント。ホスト（対局画面・リプレイ画面）が GameBoardProps を渡し、`action` イベントを受け取る。
  props.state は閲覧者の視点でマスク済み: 自分の伏せた札は数、他の人の伏せた札は "?"。
  誰が出し終えたかは picks のキーで分かる（中身は見えない）。出せるかの判定は useGameSession に任せる。
-->
<template>
  <div class="unique-board">
    <p class="unique-round">
      {{ t("games.unique_template.board.round", { round: shownRound, total: state.handSize }) }}
    </p>
    <p class="unique-status">{{ statusText }}</p>

    <ul class="unique-players">
      <li v-for="playerId in state.flow.playOrder" :key="playerId">
        <span class="unique-name">{{ nameOf(playerId) }}</span>
        <span>{{
          t("games.unique_template.board.points", { n: state.scores[playerId] ?? 0 })
        }}</span>
        <span
          v-if="isPlaying"
          class="unique-pick-state"
          :class="{ 'unique-done': playerId in state.picks }"
        >
          {{
            playerId in state.picks
              ? t("games.unique_template.board.picked")
              : t("games.unique_template.board.not_yet")
          }}
        </span>
      </li>
    </ul>

    <section v-if="state.lastRound" class="unique-last">
      <h3>{{ t("games.unique_template.board.last_round") }}</h3>
      <div class="unique-reveal">
        <figure v-for="(card, playerId) in state.lastRound.picks" :key="playerId">
          <span
            class="unique-card unique-small"
            :class="{ 'unique-winner': playerId === state.lastRound.winner }"
          >
            {{ card }}
          </span>
          <figcaption>{{ nameOf(String(playerId)) }}</figcaption>
        </figure>
      </div>
      <p>
        {{
          state.lastRound.winner
            ? t("games.unique_template.board.last_winner", { name: nameOf(state.lastRound.winner) })
            : t("games.unique_template.board.last_none")
        }}
      </p>
    </section>

    <template v-if="isPlayer && myId">
      <p v-if="myPick !== undefined" class="unique-mine">
        {{ t("games.unique_template.board.your_pick", { card: myPick }) }}
      </p>
      <div class="unique-hand">
        <button
          v-for="card in state.remaining[myId] ?? []"
          :key="card"
          type="button"
          class="unique-card"
          :class="{ 'unique-hint': isHint(isPickOf(card)), 'unique-chosen': card === myPick }"
          :disabled="!can(isPickOf(card))"
          @click="send({ type: 'PICK', card })"
        >
          {{ card }}
        </button>
      </div>
      <button
        type="button"
        class="unique-resign"
        :disabled="!isPlaying"
        @click="send({ type: 'RESIGN' })"
      >
        {{ t("games.unique_template.board.resign") }}
      </button>
    </template>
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
} from "@engine/sdk/vue";
import { UniqueRuleset, type UniqueAction, type UniqueState } from "./rules";

const props = defineProps<GameBoardProps<UniqueState>>();
const emit = defineEmits<GameBoardEmits<UniqueAction>>();
const { t } = useI18n();

const { isPlayer, isPlaying, isMyTurn, can, send, isHint } = useGameSession(
  props,
  emit,
  UniqueRuleset,
);

const state = computed(() => props.state);
const myId = computed(() => props.myPlayerId);
// 自分の伏せた札。サーバーは本人にだけ中身を送る（Secret は展開済みなので revealed で読む）
const myPick = computed(() => {
  const pick = myId.value ? revealed(props.state.picks[myId.value]) : undefined;
  return typeof pick === "number" ? pick : undefined;
});
// 終局後は最後のラウンドを出す（round は次のラウンドを指している）
const shownRound = computed(() => Math.min(props.state.round, props.state.handSize));

const isPickOf = (card: number) => (a: UniqueAction) => a.type === "PICK" && a.card === card;
const nameOf = (playerId: string) =>
  playerId === props.myPlayerId ? t("games.unique_template.board.you") : playerId;

const statusText = computed(() => {
  const s = props.state;
  if (s.status === "FINISHED") return s.message ?? "";
  if (!isPlayer.value) return t("games.unique_template.board.spectating");
  return isMyTurn.value
    ? t("games.unique_template.board.choose")
    : t("games.unique_template.board.waiting");
});
</script>

<style scoped>
.unique-board {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  padding: 1rem;
}
.unique-round,
.unique-status,
.unique-mine,
.unique-last p {
  margin: 0;
}
.unique-players {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.unique-players li {
  display: flex;
  gap: 0.5rem;
  padding: 0.25rem 0.75rem;
  border: 1px solid currentColor;
  border-radius: 999px;
}
.unique-pick-state {
  opacity: 0.6;
}
.unique-pick-state.unique-done {
  opacity: 1;
  color: #16a34a;
}
.unique-last {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
}
.unique-last h3 {
  margin: 0;
  font-size: 0.9rem;
  opacity: 0.8;
}
.unique-reveal figure {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  margin: 0;
  font-size: 0.8rem;
}
.unique-reveal,
.unique-hand {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
}
.unique-card {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 3rem;
  height: 4.25rem;
  border: 2px solid #7c3aed;
  border-radius: 0.5rem;
  background: #ede9fe;
  color: #4c1d95;
  font-size: 1.25rem;
  font-weight: 700;
  cursor: pointer;
}
.unique-card.unique-small {
  width: 2.25rem;
  height: 3rem;
  font-size: 1rem;
  cursor: default;
}
.unique-card.unique-winner {
  background: #7c3aed;
  color: #fff;
}
.unique-card.unique-chosen {
  background: #7c3aed;
  color: #fff;
}
.unique-card.unique-hint {
  box-shadow: 0 0 0 3px #f59e0b;
}
.unique-card:disabled {
  opacity: 0.45;
  cursor: default;
}
.unique-resign {
  padding: 0.5rem 1rem;
  border-radius: 0.5rem;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.unique-resign:disabled {
  opacity: 0.4;
  cursor: default;
}
</style>
