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
          {{ t("ui.progress", { n: state.record.length, total: stage.moves }) }}
        </span>
      </header>

      <div class="table">
        <!-- 盤と攻め方の持ち駒（駒台）は 3D。持ち駒を押してから行き先のマスを押す -->
        <ShogiBoard3D
          class="board3d"
          :board="state.board"
          :hands="{ 1: state.hands?.[1] ?? [], '-1': [] }"
          :show-hands="{ 1: true, '-1': false }"
          :viewer="1"
          :selected="selectedView"
          :targets="[...targets]"
          :hint="hintView"
          :last-to="lastTo"
          :compact="gameId === 'help'"
          @cell="onCell"
          @hand="(side: number, piece: number) => side === 1 && onHand(piece)"
        />
        <!-- 玉方の持ち駒（残り全部）は並べない -->
        <div class="gote-hand" data-test="gote-hand">
          <span class="hand-label">☖ {{ t("ui.defender") }}</span>
          <span class="hand-rest">{{ t("ui.restPieces") }}</span>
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
import { useGameSession } from "@engine/sdk/vue";
import ShogiBoard3D from "@engine/ext-shogi/ui/ShogiBoard3D.vue";
import {
  actionOf,
  createTsumeShogiRuleset,
  initialPosition,
  moveOf,
  type TsumeAction,
  type TsumeState,
} from "@engine/ext-tsume-shogi/rules/TsumeShogiRuleset";
import { RANDOM_PREFIX, randomStageId } from "@engine/ext-tsume-shogi/rules/catalog";
import { applyMove, legalMoves, type Move } from "@engine/ext-tsume-shogi/rules/board";
import { formatKifu, parseUsiMove } from "@engine/ext-tsume-shogi/rules/notation";
import { TSUME_CATALOG } from "@engine/ext-tsume-shogi/puzzles/catalog";
import { loadStars, recordStars } from "@engine/ext-tsume-shogi/ui/progress";

const props = defineProps<{
  state: TsumeState;
  myPlayerId?: string;
  gameId?: string;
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

/** 3D の盤に渡す、選んでいる駒（持ち駒は攻め方の駒台） */
const selectedView = computed(() => {
  const sel = selected.value;
  if (!sel) return null;
  return sel.piece !== undefined ? { side: 1 as const, piece: sel.piece } : { from: sel.from };
});

/** 光らせる手: ヘルプの図解のおすすめ、または頼んだヒント */
const hintMove = computed<Move | undefined>(() => {
  if (props.hint) return moveOf(props.hint);
  const h = props.state.hint;
  return h && "move" in h && !props.state.solved ? parseUsiMove(h.move) : undefined;
});
const hintView = computed(() => {
  const m = hintMove.value;
  return m ? { from: m.from, to: m.to, piece: m.piece, side: 1 as const } : null;
});

/** 直前の手の行き先 */
const lastTo = computed(() => {
  const last = props.state.record[props.state.record.length - 1];
  return last ? parseUsiMove(last)?.to : undefined;
});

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

const root = ref<HTMLElement | null>(null);
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<style scoped>
.tsume {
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
  width: min(100%, 1100px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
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
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* 3D の盤（盤と両側の駒台が入る横長の枠） */
.board3d {
  width: 100%;
  height: clamp(300px, 62vh, 680px);
  border-radius: 12px;
}

.gote-hand {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 10px;
  background: rgba(var(--v-theme-on-surface), 0.05);
}

.hand-label {
  font-weight: 700;
  font-size: 0.85rem;
  opacity: 0.8;
}

.hand-rest {
  opacity: 0.6;
  font-size: 0.85rem;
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
  max-width: 100%;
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
