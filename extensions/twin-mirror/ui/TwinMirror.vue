<template>
  <div ref="root" class="twin-mirror" tabindex="0">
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
            :class="{ current: state.stage?.id === s.id, cleared: starsOf(s.id) > 0 }"
            :data-stage="s.id"
            :disabled="!isMyTurn"
            @click="select(s.id)"
          >
            <span class="tile-no">{{ i + 1 }}</span>
            <span class="tile-stars">
              <span v-for="n in 3" :key="n" :class="{ on: n <= starsOf(s.id) }">★</span>
            </span>
          </button>
          <button
            class="tile random"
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
    <section v-else-if="stage && pos" class="play">
      <header class="toolbar">
        <button class="pill" data-test="back" @click="menuRequested = true">
          ← {{ t("ui.back") }}
        </button>
        <div class="title">
          <span class="tier-badge">{{ t(`tiers.${stage.tier}`) }}</span>
          <span>{{ stageTitle }}</span>
        </div>
        <span class="counter" data-test="moves">
          {{ t("ui.moves", { n: state.moves }) }}
          <small>{{ t("ui.par", { n: stage.par }) }}</small>
        </span>
      </header>

      <div
        class="board"
        :class="{ solved: state.solved }"
        :style="boardStyle"
        @pointerdown="onSwipeStart"
        @pointerup="onSwipeEnd"
      >
        <template v-for="(line, r) in stage.board.walls" :key="`r${r}`">
          <div
            v-for="(ch, c) in line"
            :key="`c${r}-${c}`"
            class="cell"
            :class="{
              wall: ch === '#',
              'goal-a': isAt(stage.goals.a, r, c),
              'goal-b': isAt(stage.goals.b, r, c),
            }"
          />
        </template>
        <div
          v-for="piece in pieces"
          :key="piece.id"
          class="piece"
          :class="[piece.id, { home: piece.home, [`bump-${piece.bump}`]: !!piece.bump }]"
          :style="{ transform: `translate(${piece.pos.col * cell}px, ${piece.pos.row * cell}px)` }"
          :data-piece="piece.id"
        >
          <span class="face">{{ piece.label }}</span>
          <span v-if="piece.arrow" class="arrow" :class="piece.arrow">➜</span>
        </div>
      </div>

      <p v-if="state.hint === 'stuck' && !state.solved" class="notice" data-test="stuck">
        {{ t("ui.stuck") }}
      </p>

      <footer v-if="!state.solved" class="controls">
        <div class="pad">
          <button
            v-for="d in padButtons"
            :key="d.dir"
            class="pad-btn"
            :class="[d.dir, { hinted: hintDir === d.dir }]"
            :data-test="`move-${d.dir}`"
            :disabled="!canPlay"
            @click="move(d.dir)"
          >
            {{ d.icon }}
          </button>
        </div>
        <div class="actions">
          <button
            class="pill"
            data-test="undo"
            :disabled="!canPlay || !state.history.length"
            @click="send({ type: 'UNDO' })"
          >
            ↶ {{ t("ui.undo") }}
          </button>
          <button
            class="pill"
            data-test="reset"
            :disabled="!canPlay || !state.moves"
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
        <div class="big-stars">
          <span v-for="n in 3" :key="n" :class="{ on: n <= state.stars }">★</span>
        </div>
        <div class="solved-moves">
          {{ t("ui.moves", { n: state.moves }) }} / {{ t("ui.par", { n: stage.par }) }}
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
  createTwinMirrorRuleset,
  type TwinMirrorAction,
  type TwinMirrorState,
} from "@engine/ext-twin-mirror/rules/TwinMirrorRuleset";
import { RANDOM_PREFIX, randomStageId } from "@engine/ext-twin-mirror/rules/catalog";
import { mirror, samePos, type Direction, type Pos } from "@engine/ext-twin-mirror/rules/board";
import { TWIN_MIRROR_CATALOG } from "@engine/ext-twin-mirror/puzzles/catalog";
import { loadStars, recordStars } from "@engine/ext-twin-mirror/ui/progress";

const props = defineProps<{
  state: TwinMirrorState;
  myPlayerId?: string;
  /** おすすめの手（ヘルプの図解・チュートリアル）。その向きのボタンとコマの矢印を光らせる */
  hint?: TwinMirrorAction;
}>();
const emit = defineEmits<{ (e: "action", action: TwinMirrorAction): void }>();

const catalog = TWIN_MIRROR_CATALOG;
const ruleset = createTwinMirrorRuleset(catalog);
const { isMyTurn, send } = useGameSession(props, emit, ruleset);

const { t: rawT } = useI18n();
const t = (key: string, params?: Record<string, unknown>) =>
  rawT(`games.twin_mirror.${key}`, params ?? {});

const stage = computed(() => props.state.stage);
const pos = computed(() => props.state.pos);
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
  stage.value ? `${stage.value.id}|${JSON.stringify(stage.value.board.walls)}` : "",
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

// --- 盤面 ---

const isAt = (p: Pos, row: number, col: number) => p.row === row && p.col === col;

/** ヒントの向き: ヘルプの図解（props.hint）か、頼んだヒント（state.hint） */
const hintDir = computed<Direction | null>(() => {
  if (props.hint?.type === "MOVE") return props.hint.direction;
  const h = props.state.hint;
  return h && h !== "stuck" && !props.state.solved ? h : null;
});

/** 動けなかったコマを小さく揺らす（直前の手で止まったコマ） */
const bumped = ref<{ a?: Direction; b?: Direction }>({});
let bumpTimer: ReturnType<typeof setTimeout> | undefined;
watch(pos, (now, before) => {
  const dir = props.state.lastMove;
  if (!now || !before || !dir) return;
  bumped.value = {
    a: samePos(now.a, before.a) ? dir : undefined,
    b: samePos(now.b, before.b) ? mirror(dir) : undefined,
  };
  clearTimeout(bumpTimer);
  bumpTimer = setTimeout(() => (bumped.value = {}), 200);
});

const pieces = computed(() => {
  const s = stage.value;
  const p = pos.value;
  if (!s || !p) return [];
  const dir = hintDir.value;
  return [
    {
      id: "a",
      label: "A",
      pos: p.a,
      home: samePos(p.a, s.goals.a),
      bump: bumped.value.a,
      arrow: dir,
    },
    {
      id: "b",
      label: "B",
      pos: p.b,
      home: samePos(p.b, s.goals.b),
      bump: bumped.value.b,
      arrow: dir && mirror(dir),
    },
  ];
});

const padButtons: { dir: Direction; icon: string }[] = [
  { dir: "up", icon: "▲" },
  { dir: "left", icon: "◀" },
  { dir: "down", icon: "▼" },
  { dir: "right", icon: "▶" },
];

function move(direction: Direction) {
  if (canPlay.value) send({ type: "MOVE", direction });
}

const KEYS: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  w: "up",
  s: "down",
  a: "left",
  d: "right",
};

/**
 * キーで動かす。フォーカスが盤面の中か、どこにも無い（ステージのボタンが消えた後など）ときだけ
 * （チャットの入力欄やヘルプの画面にフォーカスがあるときは取らない）
 */
function onKey(event: KeyboardEvent) {
  if (!canPlay.value || event.ctrlKey || event.metaKey || event.altKey) return;
  const active = document.activeElement;
  const mine = !active || active === document.body || !!root.value?.contains(active);
  if (!mine) return;
  const dir = KEYS[event.key] ?? KEYS[event.key.toLowerCase()];
  if (dir) {
    event.preventDefault();
    move(dir);
  } else if (event.key === "z" || event.key === "Z" || event.key === "Backspace") {
    event.preventDefault();
    if (props.state.history.length) send({ type: "UNDO" });
  }
}

// スワイプ（指・マウスのドラッグ）で動かす
let swipeFrom: { x: number; y: number } | null = null;
function onSwipeStart(event: PointerEvent) {
  swipeFrom = { x: event.clientX, y: event.clientY };
}
function onSwipeEnd(event: PointerEvent) {
  const from = swipeFrom;
  swipeFrom = null;
  if (!from) return;
  const dx = event.clientX - from.x;
  const dy = event.clientY - from.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
  if (Math.abs(dx) > Math.abs(dy)) move(dx > 0 ? "right" : "left");
  else move(dy > 0 ? "down" : "up");
}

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
  // 何もフォーカスされていなければ盤面に（すぐキーで遊べるように）
  if (!document.activeElement || document.activeElement === document.body) {
    root.value?.focus({ preventScroll: true });
  }
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", measure);
  window.removeEventListener("keydown", onKey);
  observer?.disconnect();
  clearTimeout(bumpTimer);
});

const cell = computed(() => {
  const s = stage.value;
  const { width, height } = area.value;
  if (!s || !width) return 48;
  const byWidth = (width - 48) / s.board.width;
  const byHeight = (height - 300) / s.board.height;
  return Math.floor(Math.max(30, Math.min(64, byWidth, Math.max(36, byHeight))));
});

const boardStyle = computed(() => ({
  "--cell": `${cell.value}px`,
  gridTemplateColumns: `repeat(${stage.value?.board.width ?? 0}, var(--cell))`,
}));
</script>

<style scoped>
.twin-mirror {
  --color-a: #3b82f6;
  --color-b: #ef4444;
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

.tile-stars span,
.big-stars span {
  color: rgba(var(--v-theme-on-surface), 0.2);
}

.tile-stars span.on,
.big-stars span.on {
  color: #f59e0b;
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

.counter small {
  font-weight: 400;
  opacity: 0.6;
  margin-left: 6px;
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
  padding: 0;
  border-radius: 10px;
  overflow: hidden;
  touch-action: none;
  background: rgba(var(--v-theme-on-surface), 0.06);
  box-shadow:
    0 0 0 6px rgb(var(--v-theme-surface)),
    0 10px 30px rgba(0, 0, 0, 0.2);
}

.cell {
  position: relative;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.06);
}

.cell.wall {
  background: rgba(var(--v-theme-on-surface), 0.72);
  border-color: transparent;
  border-radius: 4px;
  box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.25);
}

.cell.goal-a::after,
.cell.goal-b::after {
  content: "";
  position: absolute;
  inset: 18%;
  border-radius: 50%;
  border: 3px dashed var(--goal);
  opacity: 0.85;
}

.cell.goal-a {
  --goal: var(--color-a);
  background: color-mix(in srgb, var(--color-a) 10%, transparent);
}

.cell.goal-b {
  --goal: var(--color-b);
  background: color-mix(in srgb, var(--color-b) 10%, transparent);
}

.piece {
  position: absolute;
  top: 0;
  left: 0;
  width: var(--cell);
  height: var(--cell);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.14s ease-out;
  pointer-events: none;
}

.piece .face {
  width: 72%;
  height: 72%;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-size: calc(var(--cell) * 0.34);
  color: #fff;
  background: var(--piece);
  box-shadow:
    inset 0 -4px 0 rgba(0, 0, 0, 0.2),
    0 4px 10px rgba(0, 0, 0, 0.25);
  transition: box-shadow 0.2s;
}

.piece.a {
  --piece: var(--color-a);
}

.piece.b {
  --piece: var(--color-b);
}

.piece.home .face {
  box-shadow:
    inset 0 -4px 0 rgba(0, 0, 0, 0.2),
    0 0 0 4px rgba(255, 255, 255, 0.9),
    0 0 16px var(--piece);
}

/* 動けなかったコマを向きの方へ小さく揺らす */
.piece.bump-up .face {
  animation: bump-y 0.2s;
  --bump: -12%;
}
.piece.bump-down .face {
  animation: bump-y 0.2s;
  --bump: 12%;
}
.piece.bump-left .face {
  animation: bump-x 0.2s;
  --bump: -12%;
}
.piece.bump-right .face {
  animation: bump-x 0.2s;
  --bump: 12%;
}

@keyframes bump-x {
  50% {
    transform: translateX(var(--bump));
  }
}

@keyframes bump-y {
  50% {
    transform: translateY(var(--bump));
  }
}

.arrow {
  position: absolute;
  font-size: calc(var(--cell) * 0.42);
  font-weight: 900;
  color: rgb(var(--v-theme-warning));
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
  animation: nudge 0.9s ease-in-out infinite;
}

.arrow.right {
  right: -14%;
}
.arrow.left {
  left: -14%;
  transform: scaleX(-1);
}
.arrow.up {
  top: -18%;
  transform: rotate(-90deg);
}
.arrow.down {
  bottom: -18%;
  transform: rotate(90deg);
}

@keyframes nudge {
  50% {
    opacity: 0.4;
  }
}

.board.solved .piece .face {
  animation: cheer 0.6s ease-out;
}

@keyframes cheer {
  40% {
    transform: scale(1.25);
  }
}

.notice {
  margin: 0;
  color: rgb(var(--v-theme-error));
  font-size: 0.9rem;
  text-align: center;
}

.controls {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.pad {
  display: grid;
  grid-template-columns: repeat(3, 52px);
  grid-template-rows: repeat(2, 44px);
  gap: 6px;
}

.pad-btn {
  border-radius: 10px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background: rgba(var(--v-theme-surface), 0.95);
  color: inherit;
  font-size: 1.1rem;
  cursor: pointer;
  box-shadow: 0 2px 0 rgba(0, 0, 0, 0.15);
}

.pad-btn:active:not(:disabled) {
  transform: translateY(2px);
  box-shadow: none;
}

.pad-btn:disabled {
  opacity: 0.4;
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

.pad-btn.hinted {
  outline: 3px solid rgb(var(--v-theme-warning));
  outline-offset: 1px;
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

.big-stars {
  font-size: 2rem;
  letter-spacing: 4px;
}

.solved-moves {
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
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
