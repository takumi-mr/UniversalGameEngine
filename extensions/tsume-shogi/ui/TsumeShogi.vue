<template>
  <div ref="root" class="tsume" tabindex="0">
    <div v-if="!state.stage && state.status !== 'PLAYING'" class="waiting">
      {{ t("ui.waiting") }}
    </div>

    <!-- 問題を選ぶ -->
    <section v-else-if="menuOpen" class="menu">
      <header class="menu-header">
        <h2>{{ t("ui.choose") }}</h2>
        <span class="count">
          {{ t("ui.totalStars", { n: totalStars, total: catalog.stages.length * 3 }) }}
        </span>
      </header>
      <div v-for="tier in tiersWithStages" :key="tier.id" class="tier" :data-tier="tier.id">
        <h3>{{ t(`tiers.${tier.id}`) }}</h3>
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
    <section v-else-if="stage" class="play" :style="{ '--cell': `${cellPx}px` }">
      <header class="toolbar">
        <button class="pill" data-test="back" @click="menuRequested = true">
          ← {{ t("ui.back") }}
        </button>
        <div class="title">
          <span class="tier-badge">{{ t(`tiers.${stage.tier}`) }}</span>
          <span>{{ stageTitle }}</span>
        </div>
        <span class="counter" data-test="progress">
          {{ t("ui.progress", { n: state.record.length, total: stage.moves }) }}
        </span>
      </header>

      <div class="table">
        <!-- 玉方の持ち駒（残り全部） -->
        <div class="hand gote" data-test="gote-hand">
          <span class="hand-label">☖ {{ t("ui.defender") }}</span>
          <span class="hand-rest">{{ t("ui.restPieces") }}</span>
        </div>

        <div class="board-wrap">
          <div class="files">
            <span v-for="f in 9" :key="f">{{ FILE_LABELS[f - 1] }}</span>
          </div>
          <div class="board-row">
            <div class="board" :class="{ solved: state.solved }">
              <button
                v-for="(v, i) in state.board"
                :key="i"
                class="cell"
                data-cell
                :data-index="i"
                :class="cellClass(i)"
                :disabled="!canPlay && !isHintSquare(i)"
                @click="onCell(i)"
              >
                <span v-if="v !== 0" class="piece" :class="pieceClass(v)">
                  {{ PIECE_GLYPH[Math.abs(v)] }}
                </span>
              </button>
            </div>
            <div class="ranks">
              <span v-for="r in RANK_LABELS" :key="r">{{ r }}</span>
            </div>
          </div>
        </div>

        <!-- 攻め方の持ち駒（押して打つ） -->
        <div class="hand sente" data-test="sente-hand">
          <span class="hand-label">☗ {{ t("ui.attacker") }}</span>
          <template v-if="handPieces.length">
            <button
              v-for="p in handPieces"
              :key="p.type"
              class="hand-piece"
              :data-hand="p.type"
              :class="{ selected: selected?.piece === p.type, hint: isHintDrop(p.type) }"
              :disabled="!canPlay"
              @click="onHand(p.type)"
            >
              <span class="piece">{{ PIECE_GLYPH[p.type] }}</span>
              <span v-if="p.count > 1" class="hand-count">{{ p.count }}</span>
            </button>
          </template>
          <span v-else class="hand-rest">{{ t("ui.noHand") }}</span>
        </div>
      </div>

      <!-- 成る・成らない -->
      <div v-if="pendingPromotion" class="promote" data-test="promote">
        <span>{{ t("ui.promoteQuestion") }}</span>
        <button class="pill primary" data-test="promote-yes" @click="confirmPromotion(true)">
          {{ t("ui.promote") }}
        </button>
        <button class="pill" data-test="promote-no" @click="confirmPromotion(false)">
          {{ t("ui.noPromote") }}
        </button>
      </div>

      <p v-if="notice" class="notice" data-test="notice">{{ notice }}</p>
      <p v-else-if="state.failed" class="notice" data-test="failed">
        {{ t(`ui.failed.${state.failed}`) }}
      </p>
      <p v-else-if="state.hint && 'undo' in state.hint" class="notice" data-test="hint-undo">
        {{ t("ui.hintUndo") }}
      </p>

      <ol v-if="kifu.length" class="kifu" data-test="kifu">
        <li v-for="(k, i) in kifu" :key="i" :class="{ defender: i % 2 === 1 }">{{ k }}</li>
      </ol>

      <footer v-if="!state.solved" class="controls">
        <div class="actions">
          <button
            class="pill"
            data-test="undo"
            :disabled="!isMyTurn || state.record.length === 0"
            @click="send({ type: 'UNDO' })"
          >
            ↶ {{ t("ui.undo") }}
          </button>
          <button
            class="pill"
            data-test="reset"
            :disabled="!isMyTurn || state.record.length === 0"
            @click="send({ type: 'RESET' })"
          >
            ↺ {{ t("ui.reset") }}
          </button>
          <button
            class="pill"
            data-test="hint"
            :disabled="!isMyTurn"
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
import { useGameSession } from "@engine/sdk/ui";
import {
  actionOf,
  createTsumeShogiRuleset,
  initialPosition,
  moveOf,
  type TsumeAction,
  type TsumeState,
} from "@engine/ext-tsume-shogi/rules/TsumeShogiRuleset";
import { RANDOM_PREFIX, randomStageId } from "@engine/ext-tsume-shogi/rules/catalog";
import { FU, HI, applyMove, legalMoves, type Move } from "@engine/ext-tsume-shogi/rules/board";
import { PIECE_GLYPH, formatKifu, parseUsiMove } from "@engine/ext-tsume-shogi/rules/notation";
import { TSUME_CATALOG } from "@engine/ext-tsume-shogi/puzzles/catalog";
import { loadStars, recordStars } from "@engine/ext-tsume-shogi/ui/progress";

const props = defineProps<{
  state: TsumeState;
  myPlayerId?: string;
  /** おすすめの手（ヘルプの図解・チュートリアル）。動かす駒と行き先を光らせる */
  hint?: TsumeAction;
}>();
const emit = defineEmits<{ (e: "action", action: TsumeAction): void }>();

const catalog = TSUME_CATALOG;
const ruleset = createTsumeShogiRuleset(catalog);
const { isMyTurn, send, legalActions } = useGameSession(props, emit, ruleset);

const { t: rawT } = useI18n();
const t = (key: string, params?: Record<string, unknown>) =>
  rawT(`games.tsume_shogi.${key}`, params ?? {});

const FILE_LABELS = ["９", "８", "７", "６", "５", "４", "３", "２", "１"];
const RANK_LABELS = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];

const stage = computed(() => props.state.stage);
const isRandom = computed(() => !!stage.value?.id.startsWith(RANDOM_PREFIX));
const canPlay = computed(
  () => isMyTurn.value && !!stage.value && !props.state.solved && !props.state.failed,
);

// --- 問題を選ぶ ---

const saved = ref(loadStars());
const starsOf = (id: string) => Math.max(saved.value[id] ?? 0, props.state.cleared?.[id] ?? 0);
const totalStars = computed(() => catalog.stages.reduce((sum, s) => sum + starsOf(s.id), 0));
const stagesOf = (tierId: string) => catalog.stages.filter((s) => s.tier === tierId);
const tiersWithStages = computed(() => catalog.tiers.filter((t) => stagesOf(t.id).length > 0));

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
  return t("ui.stageNo", { n: stagesOf(s.tier).findIndex((d) => d.id === s.id) + 1 });
});

/** 問題が替わったら選ぶ画面を閉じる。この画面で解いたら星を記録する */
const stageKey = computed(() => (stage.value ? `${stage.value.id}|${stage.value.sfen}` : ""));
watch(stageKey, () => {
  menuRequested.value = false;
  selected.value = null;
});
watch(
  () => props.state.solved,
  (solved, was) => {
    const s = stage.value;
    if (solved && !was && s && !s.id.startsWith(RANDOM_PREFIX)) {
      saved.value = recordStars(saved.value, s.id, props.state.stars);
    }
  },
);

// --- 指す ---

/** 選んでいる駒（盤上の駒なら from、持ち駒なら piece） */
const selected = ref<{ from?: number; piece?: number } | null>(null);
/** 成る・成らないのどちらでも王手になるときに、選んでもらう手 */
const pendingPromotion = ref<{ from: number; to: number } | null>(null);
/** 手元だけで出すお知らせ（王手でない手を指そうとした など） */
const notice = ref("");

const position = computed(() => ({
  board: props.state.board,
  hands: props.state.hands,
  turn: 1 as const,
}));
/** 将棋として指せる手（王手でない手も含む。王手でない手は指す前に知らせる） */
const shogiMoves = computed<Move[]>(() =>
  canPlay.value && props.state.board.length ? legalMoves(position.value) : [],
);
/** 王手になる手（ルールセットの合法手） */
const checks = computed(() =>
  legalActions.value.flatMap((a) => (a.type === "MOVE" || a.type === "DROP" ? [moveOf(a)!] : [])),
);

/** 選んでいる駒が行けるマス */
const targets = computed(() => {
  const sel = selected.value;
  if (!sel) return new Set<number>();
  return new Set(
    shogiMoves.value
      .filter((m) => (sel.piece ? m.piece === sel.piece : m.from === sel.from))
      .map((m) => m.to),
  );
});

watch(
  () => props.state.record.length,
  () => {
    selected.value = null;
    pendingPromotion.value = null;
    notice.value = "";
  },
);

function onHand(piece: number) {
  if (!canPlay.value) return;
  notice.value = "";
  pendingPromotion.value = null;
  selected.value = selected.value?.piece === piece ? null : { piece };
}

function onCell(index: number) {
  if (!canPlay.value) return;
  notice.value = "";
  pendingPromotion.value = null;
  const sel = selected.value;
  if (sel && targets.value.has(index)) {
    play(sel, index);
    return;
  }
  const v = props.state.board[index]!;
  selected.value = v > 0 && sel?.from !== index ? { from: index } : null;
}

/** 選んだ駒を to へ。王手になる手だけを送る（成・不成の両方が王手なら選んでもらう） */
function play(sel: { from?: number; piece?: number }, to: number) {
  const candidates = checks.value.filter((m) =>
    sel.piece ? m.piece === sel.piece && m.to === to : m.from === sel.from && m.to === to,
  );
  if (candidates.length === 0) {
    notice.value = t("ui.notCheck");
    selected.value = null;
    return;
  }
  if (candidates.length > 1 && sel.from !== undefined) {
    pendingPromotion.value = { from: sel.from, to };
    return;
  }
  selected.value = null;
  send(actionOf(candidates[0]!));
}

function confirmPromotion(promote: boolean) {
  const p = pendingPromotion.value;
  pendingPromotion.value = null;
  selected.value = null;
  if (p) send({ type: "MOVE", from: p.from, to: p.to, promote });
}

// キー: Z / Backspace で 1 手戻す、Esc で選ぶのをやめる
function onKey(event: KeyboardEvent) {
  if (!stage.value || !isMyTurn.value || event.ctrlKey || event.metaKey || event.altKey) return;
  const active = document.activeElement;
  if (active && active !== document.body && !root.value?.contains(active)) return;
  const key = event.key.toLowerCase();
  if (key === "escape") {
    selected.value = null;
    pendingPromotion.value = null;
  } else if (
    (key === "z" || key === "backspace") &&
    props.state.record.length &&
    !props.state.solved
  ) {
    event.preventDefault();
    send({ type: "UNDO" });
  }
}

// --- 見た目 ---

const handPieces = computed(() => {
  const hand = props.state.hands?.[1] ?? [];
  const out: { type: number; count: number }[] = [];
  for (let type = HI; type >= FU; type--) if (hand[type]) out.push({ type, count: hand[type]! });
  return out;
});

/** 光らせる手: ヘルプの図解のおすすめ、または頼んだヒント */
const hintMove = computed<Move | undefined>(() => {
  if (props.hint) return moveOf(props.hint);
  const h = props.state.hint;
  return h && "move" in h && !props.state.solved ? parseUsiMove(h.move) : undefined;
});
const isHintSquare = (i: number) => hintMove.value?.to === i || hintMove.value?.from === i;
const isHintDrop = (piece: number) =>
  !!hintMove.value && hintMove.value.from === undefined && hintMove.value.piece === piece;

/** 直前の手の行き先 */
const lastTo = computed(() => {
  const last = props.state.record[props.state.record.length - 1];
  return last ? parseUsiMove(last)?.to : undefined;
});

function cellClass(i: number) {
  return {
    selected: selected.value?.from === i,
    target: targets.value.has(i),
    last: lastTo.value === i,
    hint: isHintSquare(i),
  };
}

const pieceClass = (v: number) => ({ gote: v < 0, promoted: Math.abs(v) >= 9 });

/** 日本語の棋譜（はじめの局面から指し直して作る） */
const kifu = computed(() => {
  const s = stage.value;
  if (!s) return [];
  let pos = initialPosition(s.sfen);
  let prevTo: number | undefined;
  return props.state.record.map((usi) => {
    const move = parseUsiMove(usi)!;
    const text = formatKifu(pos.board, move, pos.turn, prevTo);
    pos = applyMove(pos, move);
    prevTo = move.to;
    return text;
  });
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
  window.removeEventListener("resize", measure);
  window.removeEventListener("keydown", onKey);
  observer?.disconnect();
});

const cellPx = computed(() => {
  const { width, height } = area.value;
  if (!width) return 48;
  const byWidth = (width - 64) / 9.6;
  const byHeight = (height - 330) / 9;
  return Math.floor(Math.max(30, Math.min(64, byWidth, Math.max(34, byHeight))));
});
</script>

<style scoped>
.tsume {
  --wood: #e9c48a;
  --wood-dark: #c99a5b;
  --line: rgba(60, 35, 10, 0.75);
  --ink: #1f1308;
  --mark: #ef4444;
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

/* --- 問題を選ぶ --- */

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
  gap: 12px;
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

.table {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.hand {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: calc(var(--cell) + 8px);
  width: 100%;
  padding: 4px 10px;
  border-radius: 10px;
  background: rgba(var(--v-theme-on-surface), 0.05);
  flex-wrap: wrap;
}

.hand.gote {
  justify-content: flex-start;
}

.hand.sente {
  justify-content: flex-end;
}

.hand-label {
  font-weight: 700;
  font-size: 0.9rem;
  margin-right: auto;
}

.hand.sente .hand-label {
  order: 0;
}

.hand-rest {
  font-size: 0.85rem;
  opacity: 0.7;
}

.hand-piece {
  position: relative;
  width: var(--cell);
  height: var(--cell);
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 8px;
  background: transparent;
  cursor: pointer;
  padding: 0;
}

.hand-piece:disabled {
  cursor: default;
}

.hand-piece.selected {
  background: rgba(var(--v-theme-primary), 0.25);
}

.hand-piece.hint {
  outline: 3px solid #38bdf8;
  outline-offset: -3px;
  animation: blink 0.9s ease-in-out infinite;
}

.hand-count {
  position: absolute;
  right: 0;
  bottom: 0;
  font-size: 0.75rem;
  font-weight: 800;
  padding: 0 4px;
  border-radius: 999px;
  background: rgb(var(--v-theme-surface));
}

.board-wrap {
  display: flex;
  flex-direction: column;
}

.files {
  display: grid;
  grid-template-columns: repeat(9, var(--cell));
  padding-left: 6px;
  font-size: 0.8rem;
  text-align: center;
  opacity: 0.7;
}

.board-row {
  display: flex;
}

.ranks {
  display: grid;
  grid-template-rows: repeat(9, var(--cell));
  align-items: center;
  padding-left: 4px;
  font-size: 0.8rem;
  opacity: 0.7;
}

.board {
  display: grid;
  grid-template-columns: repeat(9, var(--cell));
  grid-auto-rows: var(--cell);
  border: 2px solid var(--line);
  padding: 4px;
  border-radius: 4px;
  background: linear-gradient(135deg, var(--wood), var(--wood-dark));
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
}

.cell {
  position: relative;
  border: none;
  border-right: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  background: transparent;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.cell:nth-child(9n + 1) {
  border-left: 1px solid var(--line);
}

.cell:nth-child(-n + 9) {
  border-top: 1px solid var(--line);
}

.cell:disabled {
  cursor: default;
}

.cell.last {
  background: rgba(255, 200, 80, 0.45);
}

.cell.selected {
  background: rgba(var(--v-theme-primary), 0.35);
}

.cell.target::after {
  content: "";
  position: absolute;
  width: 26%;
  height: 26%;
  border-radius: 50%;
  background: rgba(var(--v-theme-primary), 0.6);
  pointer-events: none;
}

.cell.hint {
  outline: 3px solid #38bdf8;
  outline-offset: -3px;
  animation: blink 0.9s ease-in-out infinite;
}

@keyframes blink {
  50% {
    outline-color: transparent;
  }
}

.piece {
  width: 84%;
  height: 92%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-top: 8%;
  font-family: "Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif;
  font-weight: 700;
  font-size: calc(var(--cell) * 0.5);
  line-height: 1;
  color: var(--ink);
  background: linear-gradient(160deg, #fbe7bd, #e6c384);
  clip-path: polygon(50% 0, 86% 16%, 100% 100%, 0 100%, 14% 16%);
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.35));
}

.piece.gote {
  transform: rotate(180deg);
}

.piece.promoted {
  color: #b91c1c;
}

.promote {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: center;
  padding: 8px 14px;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
}

.notice {
  margin: 0;
  color: rgb(var(--v-theme-warning));
  font-size: 0.9rem;
  text-align: center;
}

.kifu {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  max-width: calc(var(--cell) * 9 + 40px);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.9rem;
  justify-content: center;
}

.kifu li.defender {
  opacity: 0.75;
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
