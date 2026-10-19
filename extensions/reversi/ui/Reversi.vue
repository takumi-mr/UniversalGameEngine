<template>
  <div class="reversi-container">
    <div class="game-wrapper">
      <div class="side-info">
        <div class="score-card black" :class="{ active: state.currentTurn === 1 }">
          <div class="avatar">⚫</div>
          <div class="details">
            <div class="label">Black</div>
            <div class="score">
              {{ state.scores[1] }}
            </div>
          </div>
        </div>

        <div class="status-center">
          <div class="turn-msg">
            {{ state.message }}
          </div>
        </div>

        <div class="score-card white" :class="{ active: state.currentTurn === -1 }">
          <div class="avatar">⚪</div>
          <div class="details">
            <div class="label">White</div>
            <div class="score">
              {{ state.scores[-1] }}
            </div>
          </div>
        </div>
      </div>

      <ReversiBoard3D
        class="board-3d-wrap"
        :board="state.board"
        :viewer="viewer"
        :targets="targets"
        :hint="hintCell"
        :compact="gameId === 'help'"
        @cell="onCell"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
// リバーシの画面。盤は 3D（ReversiBoard3D）で、置けるマスはルールセットの合法手から出す
import { computed } from "vue";
import type { ReversiState, ReversiAction } from "@engine/ext-reversi/rules/ReversiRuleset";
import { ReversiRuleset } from "@engine/ext-reversi/rules/ReversiRuleset";
import ReversiBoard3D from "@engine/ext-reversi/ui/ReversiBoard3D.vue";
import type { ReversiSide } from "@engine/ext-reversi/ui/three/ReversiUI";
import { useGameSession } from "@engine/sdk/vue";

const props = defineProps<{
  state: ReversiState;
  myPlayerId?: string;
  gameId?: string;
  /** おすすめの手（ヒント・ヘルプ）。そのマスを光らせる */
  hint?: ReversiAction;
}>();
const emit = defineEmits<{ (e: "action", action: ReversiAction): void }>();

// legalActions は自分の手番のときだけ入る
const { legalActions, send, hint, myRole } = useGameSession(props, emit, ReversiRuleset);

/** 白で打つ人は白の側から見る（観戦者は黒の側から） */
const viewer = computed<ReversiSide>(() => (myRole.value === "-1" ? -1 : 1));

const places = computed(() =>
  legalActions.value.filter(
    (a) => a.type === "PLACE_PIECE" && a.x !== undefined && a.y !== undefined,
  ),
);
const targets = computed(() => places.value.map((a) => ({ x: a.x!, y: a.y! })));

const hintCell = computed(() => {
  const h = hint.value;
  return h?.type === "PLACE_PIECE" && h.x !== undefined && h.y !== undefined
    ? { x: h.x, y: h.y }
    : null;
});

function onCell(x: number, y: number) {
  const action = places.value.find((a) => a.x === x && a.y === y);
  if (action) send({ type: "PLACE_PIECE", x, y, color: action.color });
}
</script>

<style scoped>
@import url("https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700&display=swap");

.reversi-container {
  width: 100%;
  height: 100%;
  background: rgb(var(--v-theme-background));
  font-family: "Outfit", sans-serif;
  overflow: hidden;
}

.game-wrapper {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.side-info {
  display: flex;
  justify-content: center;
  align-items: center;
  /* 狭い画面でも左右のカードが収まるように、間隔と余白を幅に合わせて縮める */
  gap: clamp(8px, 4vw, 40px);
  padding: clamp(8px, 2vw, 20px);
  background: linear-gradient(to bottom, rgba(var(--v-theme-surface), 0.4), transparent);
  z-index: 10;
}

.score-card {
  display: flex;
  align-items: center;
  gap: clamp(6px, 2vw, 12px);
  padding: clamp(6px, 1.5vw, 10px) clamp(10px, 3vw, 20px);
  background: rgba(var(--v-theme-on-surface), 0.05);
  border-radius: 16px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  transition: all 0.3s ease;
  opacity: 0.6;
}
.score-card.active {
  opacity: 1;
  transform: scale(1.05);
  background: rgba(var(--v-theme-on-surface), 0.1);
  border-color: rgba(var(--v-theme-primary), 0.5);
  box-shadow: 0 0 20px rgba(var(--v-theme-primary), 0.2);
}

.score-card .avatar {
  font-size: 1.8rem;
}
.score-card .label {
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.7;
}
.score-card .score {
  font-size: 1.4rem;
  font-weight: 800;
  color: rgb(var(--v-theme-on-surface));
}

.status-center {
  text-align: center;
  flex: 0 1 200px;
  min-width: 0;
}
.turn-msg {
  font-size: 1rem;
  font-weight: 600;
  color: rgb(var(--v-theme-secondary));
  text-shadow: 0 0 10px rgba(var(--v-theme-secondary), 0.3);
}

.board-3d-wrap {
  flex: 1;
  min-height: 0;
}
</style>
