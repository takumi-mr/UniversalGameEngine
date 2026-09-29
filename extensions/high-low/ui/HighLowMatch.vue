<template>
  <div class="highlow-match">
    <HighLow :state="game" :my-player-id="myPlayerId" @action="emit('action', $event)" />

    <!-- 試合の状況（何ゲーム目か、勝ち数） -->
    <div class="match-hud">
      <div class="hud-title">
        {{ $t("games.high_low_match.hud.title", { target: state.targetWins }) }}
      </div>
      <div v-if="state.gameNumber > 0" class="hud-game">
        {{ $t("games.high_low_match.hud.game", { n: state.gameNumber }) }}
      </div>
      <ul class="wins">
        <li v-for="id in state.playerIds" :key="id" :class="{ me: id === myPlayerId }">
          <span class="name">{{ id }}</span>
          <span class="stars">
            <span
              v-for="i in state.targetWins"
              :key="i"
              class="star"
              :class="{ won: i <= (state.wins[id] ?? 0) }"
              >●</span
            >
          </span>
        </li>
      </ul>
    </div>

    <!-- 直前のゲームの結果（次のゲームと同時に届くので、閉じるまで表示する） -->
    <div v-if="shownGame" class="result-overlay" @click="dismissedGame = shownGame.gameNumber">
      <div class="result-card">
        <h3>{{ $t("games.high_low_match.gameResult", { n: shownGame.gameNumber }) }}</h3>
        <p class="winner">
          {{
            shownGame.winnerId
              ? $t("games.high_low_match.gameWinner", { id: shownGame.winnerId })
              : $t("games.high_low_match.gameDraw")
          }}
        </p>
        <ul class="scores">
          <li v-for="id in state.playerIds" :key="id">
            <span>{{ id }}</span>
            <span>{{ shownGame.scores[id] ?? 0 }} pt</span>
          </li>
        </ul>
        <div class="hint">{{ $t("games.high_low_match.tapToClose") }}</div>
      </div>
    </div>

    <!-- 試合終了 -->
    <div v-if="state.status === 'FINISHED'" class="result-overlay final">
      <div class="result-card">
        <h2>{{ $t("games.high_low_match.final") }}</h2>
        <p class="winner">
          {{ $t("games.high_low_match.matchWinner", { id: state.winnerIds?.[0] ?? "-" }) }}
        </p>
        <ul class="scores">
          <li v-for="id in state.playerIds" :key="id" :class="{ me: id === myPlayerId }">
            <span>{{ id }}</span>
            <span>{{ $t("games.high_low_match.winsCount", { n: state.wins[id] ?? 0 }) }}</span>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { HighLowState } from "@engine/ext-high-low/rules/HighLowRuleset";
import type {
  HighLowMatchAction,
  HighLowMatchState,
} from "@engine/ext-high-low/rules/HighLowMatchRuleset";
import HighLow from "@engine/ext-high-low/ui/HighLow.vue";

// 先取制の試合。進行中のゲーム（state.game）を HighLow にそのまま渡し、
// 盤面からのアクション（GUESS）は試合のアクションとしてそのまま送る
const props = defineProps<{
  state: HighLowMatchState;
  myPlayerId?: string;
}>();

const emit = defineEmits<{ (e: "action", action: HighLowMatchAction): void }>();

// 開始前は試合の席を見せる（ゲームのプレースホルダは空席のまま）
const game = computed<HighLowState>(() =>
  props.state.status === "WAITING"
    ? { ...props.state.game, players: props.state.players }
    : props.state.game,
);

// 最後のゲームの結果は試合終了の表示に含まれるので、終了後は出さない
const dismissedGame = ref(0);
const shownGame = computed(() => {
  const last = props.state.lastGame;
  if (!last || props.state.status === "FINISHED") return undefined;
  return dismissedGame.value === last.gameNumber ? undefined : last;
});
</script>

<style scoped>
.highlow-match {
  position: relative;
  width: 100%;
  height: 100%;
}

.match-hud {
  position: absolute;
  z-index: 5;
  top: 12px;
  right: 12px;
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

.hud-game {
  opacity: 0.8;
  margin-bottom: 4px;
}

.wins {
  margin: 0;
  padding: 0;
  list-style: none;
}

.wins li {
  display: flex;
  gap: 12px;
  justify-content: space-between;
}

.wins li.me {
  color: #ffd54f;
  font-weight: bold;
}

.star {
  font-size: 1rem;
  color: #666;
  margin-left: 2px;
}

.star.won {
  color: #ffd54f;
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
  min-width: 260px;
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

.scores {
  margin: 0;
  padding: 0;
  list-style: none;
}

.scores li {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 2px 0;
}

.scores li.me {
  color: #ffd54f;
  font-weight: bold;
}

.hint {
  margin-top: 10px;
  font-size: 0.75rem;
  opacity: 0.6;
}
</style>
