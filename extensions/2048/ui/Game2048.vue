<template>
  <div ref="root" class="g2048">
    <div class="top">
      <div class="stat">
        <span class="stat-label">{{ tr("ui.score") }}</span>
        <span class="stat-value">{{ state.score.toLocaleString() }}</span>
      </div>
      <div class="stat">
        <span class="stat-label">{{ tr("ui.best") }}</span>
        <span class="stat-value">{{ bestTile }}</span>
      </div>
      <div class="stat">
        <span class="stat-label">{{ tr("ui.moves") }}</span>
        <span class="stat-value">{{ state.moves }}</span>
      </div>
      <div class="target">{{ tr("ui.target", { target: state.target }) }}</div>
    </div>

    <div v-if="state.reached && state.status === 'PLAYING'" class="reached">
      <span>{{ tr("ui.reached", { target: state.target }) }}</span>
      <button v-if="can((a) => a.type === 'END')" class="btn" @click="send({ type: 'END' })">
        {{ tr("ui.end") }}
      </button>
    </div>

    <div
      class="board"
      :style="{ '--n': state.size }"
      @touchstart.passive="onTouchStart"
      @touchend="onTouchEnd"
    >
      <div v-for="i in state.size * state.size" :key="`bg-${i}`" class="cell" />
      <div
        v-for="tile in tiles"
        :key="tile.id"
        class="tile"
        :class="[
          tileClass(tile.value),
          { spawned: tile.id === state.lastSpawned, merged: state.lastMerged.includes(tile.id) },
        ]"
        :style="{ '--r': tile.row, '--c': tile.col }"
      >
        <div class="tile-inner" :style="{ fontSize: fontSize(tile.value) }">{{ tile.value }}</div>
      </div>

      <div v-if="state.status === 'FINISHED'" class="overlay">
        <div class="overlay-title">{{ state.reached ? tr("ui.clear") : tr("ui.gameOver") }}</div>
        <div class="overlay-score">{{ tr("ui.score") }} {{ state.score.toLocaleString() }}</div>
      </div>
    </div>

    <div v-if="isPlayer" class="pad">
      <button
        class="pad-btn up"
        :disabled="!canMove('UP')"
        :aria-label="tr('ui.up')"
        @click="move('UP')"
      >
        ▲
      </button>
      <button
        class="pad-btn left"
        :disabled="!canMove('LEFT')"
        :aria-label="tr('ui.left')"
        @click="move('LEFT')"
      >
        ◀
      </button>
      <button
        class="pad-btn down"
        :disabled="!canMove('DOWN')"
        :aria-label="tr('ui.down')"
        @click="move('DOWN')"
      >
        ▼
      </button>
      <button
        class="pad-btn right"
        :disabled="!canMove('RIGHT')"
        :aria-label="tr('ui.right')"
        @click="move('RIGHT')"
      >
        ▶
      </button>
    </div>
    <div class="hint">{{ isPlayer ? tr("ui.hint") : tr("ui.spectating") }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useGameSession } from "@engine/sdk/vue";
import {
  Game2048Ruleset,
  type Direction,
  type Game2048Action,
  type Game2048State,
} from "@engine/ext-2048/rules/Game2048Ruleset";

const props = defineProps<{ state: Game2048State; myPlayerId?: string }>();
const emit = defineEmits<{ (e: "action", action: Game2048Action): void }>();
const { isPlayer, can, send } = useGameSession(props, emit, Game2048Ruleset);
const root = ref<HTMLElement | null>(null);
const { t } = useI18n();
const tr = (key: string, params?: Record<string, unknown>) =>
  t(`games.game_2048.${key}`, params ?? {});

// タイルは id をキーに描くので、位置（--r / --c）が変わると CSS の transition でスライドして見える
const tiles = computed(() =>
  props.state.cells.flatMap((tile, i) =>
    tile ? [{ ...tile, row: Math.floor(i / props.state.size), col: i % props.state.size }] : [],
  ),
);
const bestTile = computed(() => tiles.value.reduce((m, t) => Math.max(m, t.value), 0));

const canMove = (direction: Direction) =>
  can((a) => a.type === "MOVE" && a.direction === direction);
const move = (direction: Direction) => {
  if (canMove(direction)) send({ type: "MOVE", direction });
};

const KEYS: Record<string, Direction> = {
  ArrowUp: "UP",
  ArrowDown: "DOWN",
  ArrowLeft: "LEFT",
  ArrowRight: "RIGHT",
  w: "UP",
  s: "DOWN",
  a: "LEFT",
  d: "RIGHT",
};
// ヘルプなどのダイアログが開いている間は、ダイアログの外にある盤面はキーを受け取らない
// （ヘルプの中の盤面と、後ろの対局の盤面の両方が動かないように）
const coveredByDialog = () => {
  const dialog = document.querySelector(".v-dialog.v-overlay--active");
  return !!dialog && !!root.value && !dialog.contains(root.value);
};

function onKey(e: KeyboardEvent) {
  if (coveredByDialog()) return;
  const target = e.target as HTMLElement | null;
  // チャット欄などへの入力は奪わない
  if (
    target &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  ) {
    return;
  }
  const direction = KEYS[e.key] ?? KEYS[e.key.toLowerCase()];
  if (!direction || !isPlayer.value || props.state.status !== "PLAYING") return;
  e.preventDefault();
  move(direction);
}
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));

let touchStart: { x: number; y: number } | null = null;
function onTouchStart(e: TouchEvent) {
  const touch = e.touches[0];
  touchStart = touch ? { x: touch.clientX, y: touch.clientY } : null;
}
function onTouchEnd(e: TouchEvent) {
  const touch = e.changedTouches[0];
  if (!touchStart || !touch) return;
  const dx = touch.clientX - touchStart.x;
  const dy = touch.clientY - touchStart.y;
  touchStart = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
  e.preventDefault();
  move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "RIGHT" : "LEFT") : dy > 0 ? "DOWN" : "UP");
}

const tileClass = (value: number) => (value <= 2048 ? `v${value}` : "vbig");
const fontSize = (value: number) => {
  const digits = String(value).length;
  const base = 2.6 - (props.state.size - 4) * 0.35;
  return `${Math.max(0.8, base - Math.max(0, digits - 2) * 0.45)}rem`;
};
</script>

<style scoped>
.g2048 {
  --gap: 10px;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 16px;
  box-sizing: border-box;
  overflow: auto;
  color: rgb(var(--v-theme-on-background));
  background: rgb(var(--v-theme-background));
}
.top {
  display: flex;
  align-items: stretch;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: center;
}
.stat {
  min-width: 84px;
  padding: 6px 12px;
  border-radius: 8px;
  background: #bbada0;
  color: #fff;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.stat-label {
  font-size: 0.72rem;
  font-weight: 700;
  color: #eee4da;
  text-transform: uppercase;
}
.stat-value {
  font-size: 1.25rem;
  font-weight: 800;
}
.target {
  align-self: center;
  font-weight: 700;
  opacity: 0.8;
}
.reached {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  justify-content: center;
  padding: 8px 14px;
  border-radius: 8px;
  background: rgba(237, 194, 46, 0.25);
  font-weight: 700;
}
.btn {
  padding: 6px 14px;
  border: none;
  border-radius: 6px;
  background: #8f7a66;
  color: #f9f6f2;
  font-weight: 700;
  cursor: pointer;
}

.board {
  position: relative;
  width: min(92vw, 480px, 62vh);
  aspect-ratio: 1;
  max-width: 100%;
  padding: var(--gap);
  box-sizing: border-box;
  border-radius: 10px;
  background: #bbada0;
  display: grid;
  grid-template-columns: repeat(var(--n), 1fr);
  grid-template-rows: repeat(var(--n), 1fr);
  gap: var(--gap);
  touch-action: none;
  user-select: none;
}
.cell {
  border-radius: 6px;
  background: rgba(238, 228, 218, 0.35);
}
.tile {
  --cell: calc((100% - var(--gap) * (var(--n) + 1)) / var(--n));
  position: absolute;
  top: 0;
  left: 0;
  width: var(--cell);
  height: var(--cell);
  /* 盤面の内側（padding を含む箱）を基準に、マスの位置へ動かす */
  transform: translate(
    calc(var(--gap) + var(--c) * (100% + var(--gap))),
    calc(var(--gap) + var(--r) * (100% + var(--gap)))
  );
  transition: transform 110ms ease-in-out;
  z-index: 1;
}
.tile-inner {
  width: 100%;
  height: 100%;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-family: "Clear Sans", "Helvetica Neue", Arial, sans-serif;
}
.tile.spawned .tile-inner {
  animation: appear 200ms ease 100ms backwards;
}
.tile.merged {
  z-index: 2;
}
.tile.merged .tile-inner {
  animation: pop 200ms ease 100ms backwards;
}
@keyframes appear {
  from {
    opacity: 0;
    transform: scale(0);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
@keyframes pop {
  0% {
    transform: scale(0);
  }
  50% {
    transform: scale(1.2);
  }
  100% {
    transform: scale(1);
  }
}

.v2 .tile-inner {
  background: #eee4da;
  color: #776e65;
}
.v4 .tile-inner {
  background: #ede0c8;
  color: #776e65;
}
.v8 .tile-inner {
  background: #f2b179;
  color: #f9f6f2;
}
.v16 .tile-inner {
  background: #f59563;
  color: #f9f6f2;
}
.v32 .tile-inner {
  background: #f67c5f;
  color: #f9f6f2;
}
.v64 .tile-inner {
  background: #f65e3b;
  color: #f9f6f2;
}
.v128 .tile-inner {
  background: #edcf72;
  color: #f9f6f2;
  box-shadow: 0 0 20px 4px rgba(243, 215, 116, 0.25);
}
.v256 .tile-inner {
  background: #edcc61;
  color: #f9f6f2;
  box-shadow: 0 0 20px 6px rgba(243, 215, 116, 0.32);
}
.v512 .tile-inner {
  background: #edc850;
  color: #f9f6f2;
  box-shadow: 0 0 20px 8px rgba(243, 215, 116, 0.4);
}
.v1024 .tile-inner {
  background: #edc53f;
  color: #f9f6f2;
  box-shadow: 0 0 20px 10px rgba(243, 215, 116, 0.48);
}
.v2048 .tile-inner {
  background: #edc22e;
  color: #f9f6f2;
  box-shadow: 0 0 20px 12px rgba(243, 215, 116, 0.56);
}
.vbig .tile-inner {
  background: #3c3a32;
  color: #f9f6f2;
}

.overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  border-radius: 10px;
  background: rgba(238, 228, 218, 0.75);
  color: #776e65;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  animation: appear 400ms ease;
}
.overlay-title {
  font-size: 2.4rem;
  font-weight: 900;
}
.overlay-score {
  font-size: 1.1rem;
  font-weight: 700;
}

.pad {
  display: grid;
  grid-template-columns: repeat(3, 48px);
  grid-template-rows: repeat(2, 40px);
  gap: 6px;
}
.pad-btn {
  border: none;
  border-radius: 8px;
  background: #8f7a66;
  color: #f9f6f2;
  font-size: 1rem;
  cursor: pointer;
}
.pad-btn:disabled {
  opacity: 0.35;
  cursor: default;
}
.pad-btn.up {
  grid-column: 2;
  grid-row: 1;
}
.pad-btn.left {
  grid-column: 1;
  grid-row: 2;
}
.pad-btn.down {
  grid-column: 2;
  grid-row: 2;
}
.pad-btn.right {
  grid-column: 3;
  grid-row: 2;
}
.hint {
  font-size: 0.8rem;
  opacity: 0.7;
}
</style>
