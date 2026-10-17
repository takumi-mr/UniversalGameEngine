<template>
  <div class="analysis">
    <div class="analysis-head">
      <v-btn
        size="small"
        variant="tonal"
        prepend-icon="mdi-chart-line"
        :loading="analyzing"
        :disabled="!recordId || analyzing"
        @click="run"
      >
        {{ $t("replay.analysis.run") }}
      </v-btn>
      <span v-if="!recordId" class="muted">{{ $t("replay.analysis.needsServer") }}</span>
      <!-- 評価器: 内蔵の探索 AI と、評価を受け付けている登録済みボット（AlphaZero など）。複数選ぶと並べて比べる -->
      <div
        v-else-if="available.length > 1"
        class="evaluators"
        role="group"
        :aria-label="$t('replay.analysis.evaluators', { max: MAX_EVALUATORS })"
      >
        <button
          v-for="o in available"
          :key="o.key"
          type="button"
          class="evaluator"
          :class="{ on: selected.includes(o.key) }"
          :aria-pressed="selected.includes(o.key)"
          :disabled="
            analyzing ||
            (!selected.includes(o.key) && selected.length >= MAX_EVALUATORS) ||
            (selected.includes(o.key) && selected.length === 1)
          "
          @click="toggle(o.key)"
        >
          <span v-if="selected.includes(o.key)" :class="['swatch', `series-${slotOf(o.key)}`]" />
          {{ o.key === "builtin" ? o.label : `🤖 ${o.label}` }}
        </button>
      </div>
    </div>

    <!-- 評価器ごとの進み具合・問題 -->
    <div v-for="key in selected" :key="`status-${key}`" class="status">
      <template v-if="status[key]?.running">
        <span v-if="selected.length > 1" class="status-name">{{ labelOf(key) }}</span>
        {{ $t("replay.analysis.progress", { done: status[key]!.done, total: status[key]!.total }) }}
      </template>
      <span v-if="status[key]?.notice" class="notice">
        <span v-if="selected.length > 1" class="status-name">{{ labelOf(key) }}</span>
        {{ $t(`replay.analysis.${status[key]!.notice}`) }}
      </span>
    </div>

    <template v-if="series.length">
      <div class="summary">
        <span>
          <span v-if="series.length > 1" class="status-name">{{ labelOf(primary) }}</span>
          {{ $t("replay.analysis.blunders", { count: blunderCount }) }}
        </span>
        <span v-if="series.length > 1">
          {{ $t("replay.analysis.disagreeCount", { count: disagreeCount }) }}
        </span>
      </div>

      <!-- 凡例（2 つ以上のとき）。押すとその評価器を主にする（疑問手の判定・点・表の並び順） -->
      <div v-if="series.length > 1" class="legend">
        <button
          v-for="s in series"
          :key="`legend-${s.key}`"
          type="button"
          class="legend-item"
          :class="{ primary: s.key === primary }"
          :aria-pressed="s.key === primary"
          :title="$t('replay.analysis.makePrimary')"
          @click="primaryChoice = s.key"
        >
          <span :class="['legend-line', `series-${s.slot}`]" />
          {{ s.label }}
          <span v-if="s.key === primary" class="primary-mark">{{
            $t("replay.analysis.primary")
          }}</span>
        </button>
      </div>

      <AnalysisChart
        :series="series"
        :primary-key="primary"
        :length="line.length"
        :current-id="currentId"
        @select="$emit('select', $event)"
      />
    </template>

    <!-- 今の局面の候補手（評価器ごとの勝率と順位）。押すとその手で分岐する -->
    <template v-if="rows.length">
      <div v-if="disagreeHere" class="disagree">{{ $t("replay.analysis.disagree") }}</div>
      <table class="compare">
        <thead>
          <tr>
            <th>{{ $t("replay.analysis.move") }}</th>
            <th v-for="e in entries" :key="`h-${e.evaluator}`" class="num">
              <span :class="['swatch', `series-${slotOf(e.evaluator)}`]" />
              {{ labelOf(e.evaluator) }}
            </th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.key"
            :class="{ played: row.played }"
            tabindex="0"
            @click="$emit('play', row.action)"
            @keydown.enter="$emit('play', row.action)"
          >
            <td class="mono">{{ actionText(row.action) }}</td>
            <td v-for="(v, i) in row.values" :key="`v-${i}`" class="num">
              <template v-if="v !== null">
                <strong :class="{ best: row.ranks[i] === 1 }">{{ Math.round(v * 100) }}%</strong>
                <span class="rank">#{{ row.ranks[i] }}</span>
              </template>
              <span v-else class="muted">—</span>
            </td>
            <td>
              <span v-if="row.played" class="played-mark"
                >✓ {{ $t("replay.analysis.played") }}</span
              >
            </td>
          </tr>
        </tbody>
      </table>
    </template>

    <div v-if="series.length" class="muted">
      <template v-if="selected.includes('builtin')">{{
        $t("replay.analysis.disclaimer")
      }}</template>
      <template v-if="botNames">
        {{ $t("replay.analysis.botDisclaimer", { name: botNames }) }}
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
// リプレイの解析パネル。評価器（内蔵 AI / 評価を受け付けているボット、最大 4 つ）を選んで並列に解析し、
// 勝率の推移を評価器ごとの線で重ね、今の局面の候補手を評価器ごとの勝率・順位の表で比べる。
import { computed, onMounted, watch } from "vue";
import type { BaseGameAction } from "@engine/sdk";
import { actionKey, type ReplayNode } from "@engine/shared/replay/ReplayTree";
import AnalysisChart, { type ChartSeries } from "@/components/replay/AnalysisChart.vue";
import {
  BLUNDER_LOSS,
  MAX_EVALUATORS,
  bestMovesDisagree,
  compareMoves,
  type EvaluatorMoves,
  type PositionRequest,
} from "@/components/replay/analysis";
import { useReplayAnalysis } from "@/components/replay/useReplayAnalysis";

type LineNode = Pick<ReplayNode<never, BaseGameAction>, "id" | "action">;

const props = defineProps<{
  recordId?: string;
  gameType: string;
  line: LineNode[];
  currentId: string;
  positionOfNode: (nodeId: string) => PositionRequest;
  /** 変わったら結果を全部捨てる（記録が差し替わったとき） */
  resetKey: unknown;
}>();
defineEmits<{
  (e: "select", nodeId: string): void;
  (e: "play", action: BaseGameAction): void;
}>();

const {
  available,
  labelOf,
  selected,
  primary,
  primaryChoice,
  status,
  analyzing,
  reviewsBy,
  resultsOf,
  toggle,
  run,
  reset,
  loadEvaluatorBots,
} = useReplayAnalysis({
  recordId: () => props.recordId,
  gameType: () => props.gameType,
  line: computed(() => props.line),
  positionOfNode: (id) => props.positionOfNode(id),
});

onMounted(loadEvaluatorBots);
watch(
  () => props.resetKey,
  () => reset(),
);

/** 色の番号は選んだ順（評価器を外しても残りの色は変わらないよう、選択肢の並びではなく選択の並びで決める） */
const slotOf = (key: string) => selected.value.indexOf(key) + 1;

const series = computed<ChartSeries[]>(() =>
  selected.value
    .map((key) => ({
      key,
      label: labelOf(key),
      slot: slotOf(key),
      reviews: reviewsBy.value.get(key) ?? [],
    }))
    .filter((s) => s.reviews.length > 0),
);

const blunderCount = computed(
  () =>
    (reviewsBy.value.get(primary.value) ?? []).filter((r) => (r.loss ?? 0) >= BLUNDER_LOSS).length,
);

/** 局面ごとの、評価器ごとの評価（主の評価器が先頭） */
function entriesAt(nodeId: string): EvaluatorMoves[] {
  const order = [primary.value, ...selected.value.filter((k) => k !== primary.value)];
  return order.map((evaluator) => {
    const r = resultsOf(evaluator).get(nodeId);
    return { evaluator, moves: r && r.ok && !r.terminal && r.supported ? r.moves : null };
  });
}

const disagreeCount = computed(
  () => props.line.slice(0, -1).filter((n) => bestMovesDisagree(entriesAt(n.id))).length,
);

const entries = computed(() => entriesAt(props.currentId).filter((e) => e.moves !== null));
const playedKey = computed(() => {
  const i = props.line.findIndex((n) => n.id === props.currentId);
  const next = i >= 0 ? props.line[i + 1]?.action : null;
  return next ? actionKey(next) : null;
});
const rows = computed(() =>
  entries.value.length
    ? compareMoves(entries.value, playedKey.value, selected.value.length > 1 ? 3 : 5)
    : [],
);
const disagreeHere = computed(() => bestMovesDisagree(entries.value));

const botNames = computed(() =>
  selected.value
    .filter((k) => k !== "builtin")
    .map(labelOf)
    .join(", "),
);

function actionText(action: BaseGameAction): string {
  const {
    type,
    playerId: _p,
    timestamp: _t,
    ...rest
  } = action as BaseGameAction & {
    timestamp?: number;
  };
  void _p;
  void _t;
  // 評価器ごとに手のキーの順が違うことがあるので、キーを並べ替えて同じ手を同じ見た目にする
  const sorted = Object.fromEntries(
    Object.entries(rest).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)),
  );
  const body = JSON.stringify(sorted);
  return body === "{}" ? type : `${type} ${body}`;
}
</script>

<style scoped>
/* 系列の色（AnalysisChart と同じ）。凡例・表の見本に使う */
.analysis {
  --series-1: #2a78d6;
  --series-2: #eb6834;
  --series-3: #1baf7a;
  --series-4: #eda100;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.85rem;
}
:global(.v-theme--dark) .analysis {
  --series-1: #3987e5;
  --series-2: #d95926;
  --series-3: #199e70;
  --series-4: #c98500;
}
.analysis-head,
.summary,
.legend,
.evaluators {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.evaluators {
  gap: 6px;
}
.evaluator,
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.25);
  background: transparent;
  color: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}
.evaluator.on {
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.08);
}
.evaluator:disabled {
  cursor: default;
  opacity: 0.6;
}
.legend-item {
  border-color: transparent;
}
.legend-item.primary {
  border-color: rgba(var(--v-theme-on-surface), 0.25);
}
.legend-line {
  width: 16px;
  height: 2px;
  border-radius: 1px;
}
.swatch {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
}
.series-1 {
  background: var(--series-1);
}
.series-2 {
  background: var(--series-2);
}
.series-3 {
  background: var(--series-3);
}
.series-4 {
  background: var(--series-4);
}
.primary-mark {
  font-size: 0.7rem;
  color: rgba(var(--v-theme-on-surface), 0.6);
}
.status,
.muted,
.summary {
  color: rgba(var(--v-theme-on-surface), 0.7);
}
.status-name {
  font-weight: 600;
  margin-right: 6px;
}
.notice {
  color: rgb(var(--v-theme-warning));
}
.disagree {
  color: rgb(var(--v-theme-warning));
  font-weight: 600;
}
.compare {
  border-collapse: collapse;
  width: 100%;
  font-size: 0.8rem;
}
.compare th,
.compare td {
  padding: 2px 8px;
  text-align: left;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  white-space: nowrap;
}
.compare th {
  font-weight: 500;
  color: rgba(var(--v-theme-on-surface), 0.7);
}
.compare .num {
  text-align: right;
}
.compare tbody tr {
  cursor: pointer;
}
.compare tbody tr:hover,
.compare tbody tr:focus-visible {
  background: rgba(var(--v-theme-on-surface), 0.06);
  outline: none;
}
.compare tr.played td:first-child {
  box-shadow: inset 3px 0 0 rgb(var(--v-theme-primary));
}
.best {
  text-decoration: underline;
}
.rank {
  margin-left: 4px;
  color: rgba(var(--v-theme-on-surface), 0.5);
}
.played-mark {
  color: rgb(var(--v-theme-primary));
}
.mono {
  font-family: monospace;
}
</style>
