<template>
  <div ref="root" class="nonogram" @contextmenu.prevent>
    <div v-if="!state.puzzle && state.status !== 'PLAYING'" class="waiting">
      {{ t("ui.waiting") }}
    </div>

    <!-- 問題を選ぶ -->
    <section v-else-if="menuOpen" class="menu">
      <header class="menu-header">
        <h2>{{ t("ui.choose") }}</h2>
        <span class="count">
          {{ t("ui.cleared", { n: clearedCount, total: catalog.puzzles.length }) }}
        </span>
      </header>
      <div v-for="tier in catalog.tiers" :key="tier.id" class="tier" :data-tier="tier.id">
        <h3>
          {{ t(`tiers.${tier.id}`) }}
          <small>{{ tier.width }}×{{ tier.height }}</small>
        </h3>
        <div class="tiles">
          <button
            v-for="p in puzzlesOf(tier.id)"
            :key="p.id"
            class="tile"
            :class="{ cleared: isCleared(p.id), current: state.puzzle?.id === p.id }"
            :data-puzzle="p.id"
            :disabled="!isMyTurn"
            @click="select(p.id)"
          >
            <svg
              v-if="isCleared(p.id)"
              class="thumb"
              :viewBox="`0 0 ${p.picture[0]!.length} ${p.picture.length}`"
              shape-rendering="crispEdges"
            >
              <path :d="picturePath(p.picture)" />
            </svg>
            <span v-else class="thumb mystery">?</span>
            <span class="tile-name">
              {{ isCleared(p.id) ? t(`puzzles.${p.id}`) : t("ui.mystery") }}
            </span>
            <span v-if="best[p.id]" class="tile-best">{{ formatTime(best[p.id]!) }}</span>
          </button>
          <button
            class="tile random"
            :data-puzzle="randomPuzzleId(tier.id)"
            :disabled="!isMyTurn"
            @click="select(randomPuzzleId(tier.id))"
          >
            <span class="thumb dice">🎲</span>
            <span class="tile-name">{{ t("ui.random") }}</span>
            <span v-if="best[randomPuzzleId(tier.id)]" class="tile-best">
              {{ formatTime(best[randomPuzzleId(tier.id)]!) }}
            </span>
          </button>
        </div>
      </div>
    </section>

    <!-- 盤面 -->
    <section v-else-if="puzzle" class="play">
      <header class="toolbar">
        <button class="tool-btn" data-test="back" @click="menuRequested = true">
          ← {{ t("ui.back") }}
        </button>
        <div class="title">
          <span class="tier-badge">{{ t(`tiers.${puzzle.tier}`) }}</span>
          <span class="puzzle-name">{{ puzzleTitle }}</span>
        </div>
        <span class="timer">{{ t("ui.time", { time: formatTime(elapsedMs) }) }}</span>
      </header>

      <div
        class="board"
        :class="{ solved: state.solved, editing: canEdit }"
        :style="boardStyle"
        @pointerleave="hoverAt = null"
      >
        <div class="corner" />
        <div
          v-for="(clue, c) in puzzle.colClues"
          :key="`cc${c}`"
          class="clue col-clue"
          :class="{ done: colDone[c], hl: hover?.col === c, 'edge-r': isEdge(c, puzzle.width) }"
        >
          <span v-for="(n, i) in clue.length ? clue : [0]" :key="i">{{ n }}</span>
        </div>
        <template v-for="(clue, r) in puzzle.rowClues" :key="`r${r}`">
          <div
            class="clue row-clue"
            :class="{ done: rowDone[r], hl: hover?.row === r, 'edge-b': isEdge(r, puzzle.height) }"
          >
            <span v-for="(n, i) in clue.length ? clue : [0]" :key="i">{{ n }}</span>
          </div>
          <div
            v-for="c in puzzle.width"
            :key="`c${r}-${c - 1}`"
            class="cell"
            data-cell
            :data-row="r"
            :data-col="c - 1"
            :class="cellClass(r, c - 1)"
            @pointerdown="onDown($event, r, c - 1)"
            @pointerenter="hoverAt = { row: r, col: c - 1 }"
          />
        </template>
      </div>

      <footer v-if="!state.solved" class="controls">
        <div class="tools" role="group">
          <button
            class="tool-btn"
            data-test="tool-fill"
            :class="{ active: tool === 'fill' }"
            @click="tool = 'fill'"
          >
            ■ {{ t("ui.fill") }}
          </button>
          <button
            class="tool-btn"
            data-test="tool-cross"
            :class="{ active: tool === 'cross' }"
            @click="tool = 'cross'"
          >
            × {{ t("ui.cross") }}
          </button>
          <button
            class="tool-btn subtle"
            data-test="reset"
            :disabled="!canReset"
            @click="send({ type: 'RESET' })"
          >
            ↺ {{ t("ui.reset") }}
          </button>
        </div>
        <p class="howto">{{ t("ui.howto") }}</p>
      </footer>

      <div v-else class="solved-panel" data-test="solved">
        <div class="solved-title">🎉 {{ t("ui.solved") }}</div>
        <div class="solved-name">{{ puzzleTitle }}</div>
        <div v-if="clearMs !== null" class="solved-time">
          {{ t("ui.time", { time: formatTime(clearMs) }) }}
          <span v-if="improved" class="best new">{{ t("ui.newBest") }}</span>
          <span v-else-if="bestMs !== undefined && bestMs < clearMs" class="best">
            {{ t("ui.best", { time: formatTime(bestMs) }) }}
          </span>
        </div>
        <div class="solved-actions">
          <button class="tool-btn active" data-test="next" :disabled="!isMyTurn" @click="goNext">
            {{ isRandom ? t("ui.again") : t("ui.next") }}
          </button>
          <button class="tool-btn" @click="menuRequested = true">{{ t("ui.back") }}</button>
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
  createNonogramRuleset,
  type CellRef,
  type NonogramAction,
  type NonogramState,
} from "@engine/ext-nonogram/rules/NonogramRuleset";
import { RANDOM_PREFIX, randomPuzzleId } from "@engine/ext-nonogram/rules/catalog";
import { CROSSED, FILLED, column, lineSatisfies } from "@engine/ext-nonogram/rules/clues";
import { NONOGRAM_CATALOG } from "@engine/ext-nonogram/puzzles/catalog";
import {
  beginStroke,
  extendStroke,
  strokeAction,
  type Stroke,
  type Tool,
} from "@engine/ext-nonogram/ui/stroke";
import { formatTime, loadProgress, recordClear } from "@engine/ext-nonogram/ui/progress";

const props = defineProps<{
  state: NonogramState;
  myPlayerId?: string;
  /** おすすめの手（ヘルプの図解・チュートリアル）。そのマスを光らせる */
  hint?: NonogramAction;
}>();
const emit = defineEmits<{ (e: "action", action: NonogramAction): void }>();

const catalog = NONOGRAM_CATALOG;
const ruleset = createNonogramRuleset(catalog);
const { isMyTurn, send, isHint } = useGameSession(props, emit, ruleset);

const { t: rawT } = useI18n();
const t = (key: string, params?: Record<string, unknown>) =>
  rawT(`games.nonogram.${key}`, params ?? {});

const puzzle = computed(() => props.state.puzzle);
const isRandom = computed(() => !!puzzle.value?.id.startsWith(RANDOM_PREFIX));
const isPicture = (id: string) => catalog.puzzles.some((p) => p.id === id);

// --- 問題を選ぶ ---

const progress = ref(loadProgress());
const best = computed(() => progress.value.best);
const clearedIds = computed(
  () => new Set([...progress.value.cleared, ...(props.state.cleared ?? [])]),
);
const isCleared = (id: string) => clearedIds.value.has(id);
const clearedCount = computed(() => catalog.puzzles.filter((p) => isCleared(p.id)).length);
const puzzlesOf = (tierId: string) => catalog.puzzles.filter((p) => p.tier === tierId);

/** 絵を 1 本の SVG パスにする（塗るマスごとに 1×1 の四角） */
const picturePath = (picture: readonly string[]) =>
  picture
    .flatMap((row, r) => [...row].map((ch, c) => (ch === FILLED ? `M${c} ${r}h1v1h-1z` : "")))
    .join("");

/** 「問題をえらぶ」を押した。問題が替わったら閉じる */
const menuRequested = ref(false);
const menuOpen = computed(() => !puzzle.value || menuRequested.value);

function select(puzzleId: string) {
  menuRequested.value = false;
  send({ type: "SELECT_PUZZLE", puzzleId });
}

function goNext() {
  const current = puzzle.value;
  if (!current) return;
  if (isRandom.value) return select(current.id);
  const index = catalog.puzzles.findIndex((p) => p.id === current.id);
  const next = catalog.puzzles[index + 1];
  if (next) select(next.id);
  else menuRequested.value = true;
}

const puzzleTitle = computed(() => {
  const p = puzzle.value;
  if (!p) return "";
  if (isRandom.value) return t("ui.randomTitle", { tier: t(`tiers.${p.tier}`) });
  return props.state.solved || isCleared(p.id) ? t(`puzzles.${p.id}`) : t("ui.mystery");
});

// --- タイム（この画面で問題を始めてから。解いたら止めて、この端末のベストを更新する） ---

const startedAt = ref(Date.now());
const now = ref(Date.now());
const clearMs = ref<number | null>(null);
/** この画面で解いて、前のベストを縮めた */
const improved = ref(false);
const bestMs = computed(() => (puzzle.value ? best.value[puzzle.value.id] : undefined));
const elapsedMs = computed(() => clearMs.value ?? now.value - startedAt.value);
const timer = setInterval(() => (now.value = Date.now()), 500);
onBeforeUnmount(() => clearInterval(timer));

/** 問題の見分け（おまかせは id が同じでもヒントが違う） */
const puzzleKey = computed(() =>
  puzzle.value ? `${puzzle.value.id}|${JSON.stringify(puzzle.value.rowClues)}` : "",
);
watch(
  () => [puzzleKey.value, props.state.solved] as const,
  ([key, solved], [prevKey, prevSolved]) => {
    if (key !== prevKey) menuRequested.value = false;
    if (!solved && (key !== prevKey || prevSolved)) {
      startedAt.value = now.value = Date.now();
      clearMs.value = null;
      improved.value = false;
    } else if (solved && !prevSolved && key === prevKey && puzzle.value) {
      // この画面で解いたときだけ記録する（解いた後に開き直しても記録しない）
      const ms = Date.now() - startedAt.value;
      clearMs.value = ms;
      const hadBest = bestMs.value !== undefined;
      const result = recordClear(progress.value, puzzle.value.id, ms, isPicture(puzzle.value.id));
      improved.value = hadBest && result.newBest;
      progress.value = result.progress;
    }
  },
);

// --- 盤面 ---

const tool = ref<Tool>("fill");
const stroke = ref<Stroke | null>(null);
const hoverAt = ref<CellRef | null>(null);
const canEdit = computed(() => isMyTurn.value && !!puzzle.value && !props.state.solved);
/** 押せるときだけ、指しているマスの行・列を薄く光らせる */
const hover = computed(() => (canEdit.value ? hoverAt.value : null));
const canReset = computed(() => canEdit.value && props.state.grid.some((row) => /[^.]/.test(row)));

const rowDone = computed(
  () =>
    puzzle.value?.rowClues.map((clue, r) => lineSatisfies(props.state.grid[r] ?? "", clue)) ?? [],
);
const colDone = computed(
  () =>
    puzzle.value?.colClues.map((clue, c) => lineSatisfies(column(props.state.grid, c), clue)) ?? [],
);

/** なぞっている途中の見た目（"r,c" → 印の文字） */
const preview = computed(() => {
  const map = new Map<string, string>();
  if (!stroke.value) return map;
  const action = strokeAction(props.state.grid, stroke.value);
  const ch = action?.mark === "fill" ? FILLED : action?.mark === "cross" ? CROSSED : ".";
  for (const cell of action?.cells ?? []) map.set(`${cell.row},${cell.col}`, ch);
  return map;
});

const isEdge = (index: number, size: number) => index % 5 === 4 && index !== size - 1;

function cellClass(row: number, col: number) {
  const p = puzzle.value!;
  const ch = preview.value.get(`${row},${col}`) ?? props.state.grid[row]?.[col];
  return {
    filled: ch === FILLED,
    crossed: ch === CROSSED,
    preview: preview.value.has(`${row},${col}`),
    hl: hover.value?.row === row || hover.value?.col === col,
    "edge-r": isEdge(col, p.width),
    "edge-b": isEdge(row, p.height),
    hint: isHint((a) => a.type === "MARK" && a.cells.some((c) => c.row === row && c.col === col)),
  };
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
  if (typeof ResizeObserver !== "undefined" && root.value) {
    observer = new ResizeObserver(measure);
    observer.observe(root.value);
  }
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", measure);
  observer?.disconnect();
});

/** ヒントの数字の並びがマス何個分の場所をとるか（数字 1 つ ≒ 0.6 マス） */
const clueSpan = (clues: number[][]) => Math.max(1, ...clues.map((c) => c.length)) * 0.6 + 0.5;

const cellPx = computed(() => {
  const p = puzzle.value;
  const { width, height } = area.value;
  if (!p || !width) return 30;
  // 盤の余白・道具のボタン・見出しの分を引く。高さが足りないときは縦に流す（小さくしすぎない）
  const byWidth = (width - 64) / (p.width + clueSpan(p.rowClues));
  const byHeight = (height - 200) / (p.height + clueSpan(p.colClues));
  return Math.floor(Math.max(14, Math.min(44, byWidth, Math.max(22, byHeight))));
});

const boardStyle = computed(() => ({
  "--cell": `${cellPx.value}px`,
  gridTemplateColumns: `auto repeat(${puzzle.value?.width ?? 0}, var(--cell))`,
}));

function cellAt(event: PointerEvent): CellRef | undefined {
  const el = document.elementFromPoint?.(event.clientX, event.clientY);
  const cell = el instanceof HTMLElement ? el.closest<HTMLElement>("[data-cell]") : null;
  if (!cell) return undefined;
  return { row: Number(cell.dataset.row), col: Number(cell.dataset.col) };
}

function onDown(event: PointerEvent, row: number, col: number) {
  if (!canEdit.value || (event.button !== 0 && event.button !== 2)) return;
  event.preventDefault();
  const use: Tool = event.button === 2 ? "cross" : tool.value;
  stroke.value = beginStroke(props.state.grid, { row, col }, use);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
}

function onMove(event: PointerEvent) {
  const at = stroke.value && cellAt(event);
  if (at && stroke.value) {
    stroke.value = extendStroke(stroke.value, at);
    hoverAt.value = at;
  }
}

function stopListening() {
  window.removeEventListener("pointermove", onMove);
  window.removeEventListener("pointerup", onUp);
  window.removeEventListener("pointercancel", onCancel);
}

function onUp() {
  stopListening();
  const current = stroke.value;
  stroke.value = null;
  if (!current || !canEdit.value) return;
  const action = strokeAction(props.state.grid, current);
  if (action) send({ type: "MARK", ...action });
}

function onCancel() {
  stopListening();
  stroke.value = null;
}

onBeforeUnmount(stopListening);
</script>

<style scoped>
.nonogram {
  width: 100%;
  height: 100%;
  overflow: auto;
  display: flex;
  justify-content: center;
  padding: 16px;
  color: rgb(var(--v-theme-on-surface));
  user-select: none;
}

.waiting {
  align-self: center;
  opacity: 0.7;
}

/* --- 問題を選ぶ --- */

.menu {
  width: min(100%, 760px);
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
  color: rgb(var(--v-theme-primary));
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
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: 10px;
}

.tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 10px 6px;
  border-radius: 12px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background: rgba(var(--v-theme-surface), 0.8);
  color: inherit;
  cursor: pointer;
  font: inherit;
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

.tile.cleared .tile-name {
  font-weight: 700;
}

.thumb {
  width: 56px;
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: rgba(var(--v-theme-on-surface), 0.06);
}

svg.thumb path {
  fill: rgb(var(--v-theme-primary));
}

.thumb.mystery {
  font-size: 1.6rem;
  font-weight: 800;
  opacity: 0.4;
}

.thumb.dice {
  font-size: 1.8rem;
}

.tile-name {
  font-size: 0.85rem;
}

.tile-best {
  font-size: 0.75rem;
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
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

.timer {
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
}

.tool-btn {
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background: rgba(var(--v-theme-surface), 0.9);
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.tool-btn.active {
  background: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
}

.tool-btn.subtle {
  opacity: 0.85;
}

.tool-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.board {
  --cell: 30px;
  display: grid;
  grid-auto-rows: var(--cell);
  grid-template-rows: auto;
  touch-action: none;
  background: rgb(var(--v-theme-surface));
  padding: 8px;
  border-radius: 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
}

.clue {
  display: flex;
  gap: 4px;
  font-weight: 700;
  font-size: calc(var(--cell) * 0.5);
  font-variant-numeric: tabular-nums;
  color: rgb(var(--v-theme-on-surface));
  transition: opacity 0.2s;
}

.clue.done {
  opacity: 0.3;
}

.clue.hl {
  background: rgba(var(--v-theme-primary), 0.1);
}

.col-clue {
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  gap: 0;
  padding-bottom: 4px;
  line-height: 1.15;
}

.row-clue {
  justify-content: flex-end;
  /* 2 桁の数字（10 1 → 「101」）と見間違えないよう広めに空ける */
  gap: calc(var(--cell) * 0.3);
  align-items: center;
  padding-right: 6px;
}

.col-clue.edge-r {
  box-shadow: inset -2px 0 0 rgba(var(--v-theme-on-surface), 0.45);
}

.row-clue.edge-b {
  box-shadow: inset 0 -2px 0 rgba(var(--v-theme-on-surface), 0.45);
}

.cell {
  position: relative;
  border-right: 1px solid rgba(var(--v-theme-on-surface), 0.18);
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.18);
  background: rgb(var(--v-theme-surface));
  transition: background-color 0.12s;
}

.board.editing .cell {
  cursor: pointer;
}

.cell.hl {
  background: rgba(var(--v-theme-primary), 0.07);
}

.cell.edge-r {
  border-right: 2px solid rgba(var(--v-theme-on-surface), 0.45);
}

.cell.edge-b {
  border-bottom: 2px solid rgba(var(--v-theme-on-surface), 0.45);
}

.cell.filled {
  background: rgb(var(--v-theme-on-surface));
}

.cell.crossed::after {
  content: "×";
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: calc(var(--cell) * 0.7);
  line-height: 1;
  color: rgba(var(--v-theme-on-surface), 0.45);
}

.cell.preview {
  opacity: 0.6;
}

.cell.hint {
  outline: 3px solid rgb(var(--v-theme-warning));
  outline-offset: -3px;
  z-index: 1;
}

/* 解けたら × と線を消して絵だけにする */
.board.solved .cell {
  border-color: transparent;
}

.board.solved .cell.crossed::after {
  opacity: 0;
}

.board.solved .cell.filled {
  background: rgb(var(--v-theme-primary));
  animation: reveal 0.6s ease-out both;
}

.board.solved .clue {
  opacity: 0.25;
}

@keyframes reveal {
  from {
    transform: scale(0.6);
    filter: brightness(1.6);
  }
  to {
    transform: scale(1);
    filter: none;
  }
}

.controls {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.tools {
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

.solved-name {
  font-size: 1.1rem;
  font-weight: 700;
}

.solved-time {
  font-variant-numeric: tabular-nums;
  display: flex;
  gap: 10px;
}

.solved-time .best {
  opacity: 0.6;
}

.solved-time .best.new {
  opacity: 1;
  font-weight: 700;
  color: rgb(var(--v-theme-warning));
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
