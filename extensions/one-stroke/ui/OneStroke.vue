<template>
  <div ref="root" class="one-stroke" tabindex="0">
    <div v-if="!state.stage && state.status !== 'PLAYING'" class="waiting">
      {{ t("ui.waiting") }}
    </div>

    <!-- ステージを選ぶ -->
    <section v-else-if="menuOpen" class="menu">
      <header class="menu-header">
        <h2>{{ t("ui.choose") }}</h2>
        <span class="count">
          {{ t("ui.totalStars", { n: totalStars, total: catalog.stages.length * 3 }) }}
        </span>
      </header>
      <div v-for="tier in catalog.tiers" :key="tier.id" class="tier" :data-tier="tier.id">
        <h3>
          {{ t(`tiers.${tier.id}`) }}
          <small>{{ tier.width }}×{{ tier.height }}</small>
        </h3>
        <div class="tiles">
          <button
            v-for="(s, i) in stagesOf(tier.id)"
            :key="s.id"
            class="tile"
            :class="{ current: state.stage?.id === s.id }"
            :data-stage="s.id"
            :disabled="!isMyTurn"
            @click="select(s.id)"
          >
            <span class="tile-no">{{ i + 1 }}</span>
            <span class="stars">
              <span v-for="n in 3" :key="n" :class="{ on: n <= starsOf(s.id) }">★</span>
            </span>
          </button>
          <button
            class="tile"
            :data-stage="randomStageId(tier.id)"
            :disabled="!isMyTurn"
            @click="select(randomStageId(tier.id))"
          >
            <span class="tile-no">🎲</span>
            <span class="tile-label">{{ t("ui.random") }}</span>
          </button>
        </div>
      </div>
    </section>

    <!-- 盤面 -->
    <section v-else-if="stage" class="play">
      <header class="toolbar">
        <button class="pill" data-test="back" @click="menuRequested = true">
          ← {{ t("ui.back") }}
        </button>
        <div class="title">
          <span class="tier-badge">{{ t(`tiers.${stage.tier}`) }}</span>
          <span>{{ stageTitle }}</span>
        </div>
        <span class="counter" data-test="progress">
          {{ t("ui.progress", { n: shownPath.length, total: stage.cells }) }}
        </span>
      </header>

      <div
        class="board"
        :class="{ solved: state.solved, editing: canPlay }"
        :style="boardStyle"
        @pointerdown="onDown"
      >
        <div
          v-for="cell in stage.width * stage.height"
          :key="cell - 1"
          class="cell"
          data-cell
          :data-index="cell - 1"
          :class="cellClass(cell - 1)"
        />
        <svg class="line" :viewBox="`0 0 ${stage.width} ${stage.height}`">
          <polyline :points="linePoints" />
          <circle
            v-if="shownPath.length"
            class="head"
            :cx="colOf(stage, shownPath[shownPath.length - 1]!) + 0.5"
            :cy="rowOf(stage, shownPath[shownPath.length - 1]!) + 0.5"
            r="0.2"
          />
        </svg>
        <span
          class="start-mark"
          :style="{
            transform: `translate(${colOf(stage, stage.start) * cellPx}px, ${rowOf(stage, stage.start) * cellPx}px)`,
          }"
        />
      </div>

      <p v-if="backHint !== null && !state.solved" class="notice" data-test="hint-back">
        {{ t("ui.hintBack") }}
      </p>

      <footer v-if="!state.solved" class="controls">
        <div class="actions">
          <button
            class="pill"
            data-test="undo"
            :disabled="!canPlay || state.path.length < 2"
            @click="send({ type: 'DRAW', keep: state.path.length - 1, cells: [] })"
          >
            ↶ {{ t("ui.undo") }}
          </button>
          <button
            class="pill"
            data-test="reset"
            :disabled="!canPlay || state.path.length < 2"
            @click="send({ type: 'RESET' })"
          >
            ↺ {{ t("ui.reset") }}
          </button>
          <button
            class="pill"
            data-test="hint"
            :disabled="!canPlay"
            :title="t('ui.hintNote')"
            @click="send({ type: 'HINT' })"
          >
            💡 {{ t("ui.hint") }}
          </button>
        </div>
        <p class="howto">{{ t("ui.howto") }}</p>
      </footer>

      <div v-else class="solved-panel" data-test="solved">
        <div class="solved-title">{{ t("ui.solved") }}</div>
        <div class="stars big">
          <span v-for="n in 3" :key="n" :class="{ on: n <= state.stars }">★</span>
        </div>
        <div class="solved-actions">
          <button class="pill primary" data-test="next" :disabled="!isMyTurn" @click="goNext">
            {{ isRandom ? t("ui.again") : t("ui.next") }}
          </button>
          <button class="pill" @click="menuRequested = true">{{ t("ui.back") }}</button>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useGameSession } from "@engine/sdk/vue";
import {
  createOneStrokeRuleset,
  type OneStrokeAction,
  type OneStrokeState,
} from "@engine/ext-one-stroke/rules/OneStrokeRuleset";
import { RANDOM_PREFIX, randomStageId } from "@engine/ext-one-stroke/rules/catalog";
import { colOf, isOpen, neighbors, rowOf } from "@engine/ext-one-stroke/rules/grid";
import { ONE_STROKE_CATALOG } from "@engine/ext-one-stroke/puzzles/catalog";
import { beginTrace, traceAction, traceTo } from "@engine/ext-one-stroke/ui/stroke";
import { loadStars, recordStars } from "@engine/ext-one-stroke/ui/progress";

const props = defineProps<{
  state: OneStrokeState;
  myPlayerId?: string;
  /** おすすめの手（ヘルプの図解・チュートリアル）。のばす先のマスを光らせる */
  hint?: OneStrokeAction;
}>();
const emit = defineEmits<{ (e: "action", action: OneStrokeAction): void }>();

const catalog = ONE_STROKE_CATALOG;
const ruleset = createOneStrokeRuleset(catalog);
const { isMyTurn, send } = useGameSession(props, emit, ruleset);

const { t: rawT } = useI18n();
const t = (key: string, params?: Record<string, unknown>) =>
  rawT(`games.one_stroke.${key}`, params ?? {});

const stage = computed(() => props.state.stage);
const isRandom = computed(() => !!stage.value?.id.startsWith(RANDOM_PREFIX));
const canPlay = computed(() => isMyTurn.value && !!stage.value && !props.state.solved);

// --- ステージを選ぶ ---

const saved = ref(loadStars());
const starsOf = (id: string) => Math.max(saved.value[id] ?? 0, props.state.cleared?.[id] ?? 0);
const totalStars = computed(() => catalog.stages.reduce((sum, s) => sum + starsOf(s.id), 0));
const stagesOf = (tierId: string) => catalog.stages.filter((s) => s.tier === tierId);

const menuRequested = ref(false);
const menuOpen = computed(() => !stage.value || menuRequested.value);

function select(stageId: string) {
  menuRequested.value = false;
  send({ type: "SELECT_STAGE", stageId });
}

function goNext() {
  const current = stage.value;
  if (!current) return;
  if (isRandom.value) return select(current.id);
  const index = catalog.stages.findIndex((s) => s.id === current.id);
  const next = catalog.stages[index + 1];
  if (next) select(next.id);
  else menuRequested.value = true;
}

const stageTitle = computed(() => {
  const s = stage.value;
  if (!s) return "";
  if (isRandom.value) return t("ui.randomTitle", { tier: t(`tiers.${s.tier}`) });
  return String(stagesOf(s.tier).findIndex((d) => d.id === s.id) + 1);
});

/** ステージが替わったら選ぶ画面を閉じる。この画面で解いたら星を記録する */
const stageKey = computed(() =>
  stage.value ? `${stage.value.id}|${stage.value.blocks.join("/")}|${stage.value.start}` : "",
);
watch(stageKey, () => (menuRequested.value = false));
watch(
  () => props.state.solved,
  (solved, was) => {
    const s = stage.value;
    if (solved && !was && s && !s.id.startsWith(RANDOM_PREFIX)) {
      saved.value = recordStars(saved.value, s.id, props.state.stars);
    }
  },
);

// --- 線を引く ---

/** なぞっている途中の線（指を離すまでは手元だけで描く） */
const trace = ref<number[] | null>(null);
const shownPath = computed(() => trace.value ?? props.state.path);
const visited = computed(() => new Set(shownPath.value));

function cellAt(event: PointerEvent): number | undefined {
  const el = document.elementFromPoint?.(event.clientX, event.clientY);
  const cell = el instanceof HTMLElement ? el.closest<HTMLElement>("[data-cell]") : null;
  return cell ? Number(cell.dataset.index) : undefined;
}

function onDown(event: PointerEvent) {
  const s = stage.value;
  if (!canPlay.value || !s || event.button !== 0) return;
  const target =
    event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-cell]") : null;
  const cell = target ? Number(target.dataset.index) : cellAt(event);
  if (cell === undefined) return;
  const begun = beginTrace(s, props.state.path, cell);
  if (!begun) return;
  event.preventDefault();
  trace.value = begun;
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
}

function onMove(event: PointerEvent) {
  const s = stage.value;
  const cell = cellAt(event);
  if (!s || !trace.value || cell === undefined || !isOpen(s, cell)) return;
  trace.value = traceTo(s, trace.value, cell);
}

function stopListening() {
  window.removeEventListener("pointermove", onMove);
  window.removeEventListener("pointerup", onUp);
  window.removeEventListener("pointercancel", onCancel);
}

function onUp() {
  stopListening();
  const current = trace.value;
  trace.value = null;
  if (!current || !canPlay.value) return;
  const action = traceAction(props.state.path, current);
  if (action) send({ type: "DRAW", ...action });
}

function onCancel() {
  stopListening();
  trace.value = null;
}

// キー: 矢印・WASD で線の先を動かす（1 つ前のマスへ向かうと戻る）、Z で 1 マス戻す
const KEYS: Record<string, [number, number]> = {
  arrowup: [-1, 0],
  arrowdown: [1, 0],
  arrowleft: [0, -1],
  arrowright: [0, 1],
  w: [-1, 0],
  s: [1, 0],
  a: [0, -1],
  d: [0, 1],
};

/** フォーカスが盤面の中か、どこにも無いときだけキーを取る（チャット・ヘルプと取り合わない） */
function onKey(event: KeyboardEvent) {
  const s = stage.value;
  if (!s || !canPlay.value || event.ctrlKey || event.metaKey || event.altKey) return;
  const active = document.activeElement;
  if (active && active !== document.body && !root.value?.contains(active)) return;
  const key = event.key.toLowerCase();
  const path = props.state.path;
  if (key === "z" || key === "backspace") {
    event.preventDefault();
    if (path.length > 1) send({ type: "DRAW", keep: path.length - 1, cells: [] });
    return;
  }
  const delta = KEYS[key];
  if (!delta) return;
  event.preventDefault();
  const end = path[path.length - 1]!;
  const row = rowOf(s, end) + delta[0];
  const col = colOf(s, end) + delta[1];
  if (row < 0 || row >= s.height || col < 0 || col >= s.width) return;
  const next = row * s.width + col;
  if (next === path[path.length - 2]) send({ type: "DRAW", keep: path.length - 1, cells: [] });
  else if (neighbors(s, end).includes(next) && !path.includes(next)) {
    send({ type: "DRAW", keep: path.length, cells: [next] });
  }
}

// --- 見た目 ---

/** ヒント: 光らせるマス（のばす先、または戻る先） */
const hintCells = computed<Set<number>>(() => {
  const h = props.hint;
  if (h?.type === "DRAW") {
    return new Set(h.cells.length ? h.cells : [props.state.path[h.keep - 1]!]);
  }
  const sh = props.state.hint;
  if (!sh || props.state.solved) return new Set();
  return new Set("next" in sh ? [sh.next] : [props.state.path[sh.back - 1]!]);
});
const backHint = computed(() => {
  const sh = props.state.hint;
  return sh && "back" in sh ? sh.back : null;
});

function cellClass(cell: number) {
  const s = stage.value!;
  return {
    block: !isOpen(s, cell),
    visited: visited.value.has(cell),
    hint: hintCells.value.has(cell),
  };
}

const linePoints = computed(() => {
  const s = stage.value;
  if (!s) return "";
  return shownPath.value.map((c) => `${colOf(s, c) + 0.5},${rowOf(s, c) + 0.5}`).join(" ");
});

// --- マスの大きさ: 画面に入る幅と、画面の下端までの高さから決める ---

const root = ref<HTMLElement | null>(null);
const area = ref({ width: 0, height: 0 });
function measure() {
  const el = root.value;
  if (!el) return;
  const top = el.getBoundingClientRect().top;
  area.value = { width: el.clientWidth, height: window.innerHeight - Math.max(0, top) };
}
let observer: ResizeObserver | undefined;
onMounted(() => {
  measure();
  window.addEventListener("resize", measure);
  window.addEventListener("keydown", onKey);
  if (typeof ResizeObserver !== "undefined" && root.value) {
    observer = new ResizeObserver(measure);
    observer.observe(root.value);
  }
});
onBeforeUnmount(() => {
  stopListening();
  window.removeEventListener("resize", measure);
  window.removeEventListener("keydown", onKey);
  observer?.disconnect();
});

const cellPx = computed(() => {
  const s = stage.value;
  const { width, height } = area.value;
  if (!s || !width) return 52;
  const byWidth = (width - 48) / s.width;
  const byHeight = (height - 220) / s.height;
  return Math.floor(Math.max(30, Math.min(72, byWidth, Math.max(36, byHeight))));
});

const boardStyle = computed(() => ({
  "--cell": `${cellPx.value}px`,
  gridTemplateColumns: `repeat(${stage.value?.width ?? 0}, var(--cell))`,
}));
</script>

<style scoped>
.one-stroke {
  --line: #6366f1;
  --line-done: #22c55e;
  width: 100%;
  height: 100%;
  overflow: auto;
  display: flex;
  justify-content: center;
  padding: 16px;
  color: rgb(var(--v-theme-on-surface));
  outline: none;
  user-select: none;
}

.waiting {
  align-self: center;
  opacity: 0.7;
}

/* --- ステージを選ぶ --- */

.menu {
  width: min(100%, 720px);
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.menu-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.menu-header h2 {
  margin: 0;
  font-size: 1.4rem;
}

.count {
  font-weight: 700;
  color: #f59e0b;
}

.tier h3 {
  margin: 0 0 8px;
  font-size: 1.05rem;
}

.tier h3 small {
  opacity: 0.6;
  font-weight: 400;
  margin-left: 6px;
}

.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: 10px;
}

.tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 10px 4px;
  border-radius: 12px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background: rgba(var(--v-theme-surface), 0.85);
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition:
    transform 0.15s,
    box-shadow 0.15s;
}

.tile:hover:not(:disabled) {
  transform: translateY(-2px);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.15);
}

.tile:disabled {
  cursor: default;
  opacity: 0.7;
}

.tile.current {
  border-color: rgb(var(--v-theme-primary));
}

.tile-no {
  font-size: 1.3rem;
  font-weight: 800;
}

.tile-label {
  font-size: 0.8rem;
}

.stars span {
  color: rgba(var(--v-theme-on-surface), 0.2);
}

.stars span.on {
  color: #f59e0b;
}

.stars.big {
  font-size: 2rem;
  letter-spacing: 4px;
}

/* --- 盤面 --- */

.play {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  max-width: 100%;
}

.toolbar {
  width: 100%;
  min-width: min(100%, 360px);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
}

.tier-badge {
  font-size: 0.75rem;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(var(--v-theme-primary), 0.15);
  color: rgb(var(--v-theme-primary));
}

.counter {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}

.pill {
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background: rgba(var(--v-theme-surface), 0.9);
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.pill.primary {
  background: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
}

.pill:disabled {
  opacity: 0.4;
  cursor: default;
}

.board {
  position: relative;
  display: grid;
  grid-auto-rows: var(--cell);
  border-radius: 12px;
  overflow: hidden;
  touch-action: none;
  background: rgba(var(--v-theme-on-surface), 0.04);
  box-shadow:
    0 0 0 6px rgb(var(--v-theme-surface)),
    0 10px 30px rgba(0, 0, 0, 0.2);
}

.board.editing {
  cursor: pointer;
}

.cell {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  background: rgb(var(--v-theme-surface));
  transition: background-color 0.15s;
}

.cell.visited {
  background: color-mix(in srgb, var(--line) 18%, rgb(var(--v-theme-surface)));
}

.cell.block {
  background: rgba(var(--v-theme-on-surface), 0.78);
  border-color: transparent;
}

.cell.hint {
  outline: 3px solid rgb(var(--v-theme-warning));
  outline-offset: -3px;
  animation: blink 0.9s ease-in-out infinite;
}

@keyframes blink {
  50% {
    outline-color: transparent;
  }
}

.board.solved .cell.visited {
  background: color-mix(in srgb, var(--line-done) 22%, rgb(var(--v-theme-surface)));
}

/* 線は盤の上に SVG で描く（1 マス = 1） */
.line {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.line polyline {
  fill: none;
  stroke: var(--line);
  stroke-width: 0.32;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: stroke 0.3s;
}

.line .head {
  fill: #fff;
  stroke: var(--line);
  stroke-width: 0.08;
}

.board.solved .line polyline {
  stroke: var(--line-done);
}

.board.solved .line .head {
  stroke: var(--line-done);
}

.start-mark {
  position: absolute;
  top: 0;
  left: 0;
  width: var(--cell);
  height: var(--cell);
  pointer-events: none;
}

.start-mark::after {
  content: "";
  position: absolute;
  inset: 24%;
  border-radius: 50%;
  border: 3px solid var(--line);
  background: rgb(var(--v-theme-surface));
}

.notice {
  margin: 0;
  color: rgb(var(--v-theme-warning));
  font-size: 0.9rem;
  text-align: center;
}

.controls {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: center;
}

.howto {
  margin: 0;
  font-size: 0.8rem;
  opacity: 0.6;
  text-align: center;
}

.solved-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 14px 28px;
  border-radius: 16px;
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  animation: pop 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.solved-title {
  font-size: 1.4rem;
  font-weight: 800;
  color: rgb(var(--v-theme-primary));
}

.solved-actions {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}

@keyframes pop {
  from {
    transform: translateY(16px) scale(0.92);
    opacity: 0;
  }
  to {
    transform: none;
    opacity: 1;
  }
}
</style>
