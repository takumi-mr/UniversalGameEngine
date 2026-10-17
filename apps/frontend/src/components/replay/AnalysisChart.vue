<template>
  <svg
    class="chart"
    :viewBox="`0 0 ${W} ${H}`"
    role="img"
    :aria-label="$t('replay.analysis.chartLabel')"
    preserveAspectRatio="none"
  >
    <!-- 勝率 50% の線 -->
    <line :x1="PAD" :x2="W - PAD" :y1="yOf(0.5)" :y2="yOf(0.5)" class="mid" />
    <!-- 主の評価器の損失（バーの長さ = 勝率の下がり幅）。疑問手は強調する -->
    <template v-for="r in primaryPoints" :key="`loss-${r.review.nodeId}`">
      <rect
        v-if="r.review.loss !== null && r.review.loss > 0.01"
        :x="xOf(r.review.index) - 2"
        :y="H - PAD - r.review.loss * (H - PAD * 2)"
        width="4"
        :height="r.review.loss * (H - PAD * 2)"
        :class="['loss', { blunder: r.review.loss >= blunderLoss }]"
      />
    </template>
    <!-- 形勢（基準のプレイヤーから見た勝率）。評価器ごとに 1 本。主の評価器を最後に描いて前に出す -->
    <polyline
      v-for="s in drawOrder"
      :key="`line-${s.key}`"
      :points="s.path"
      :class="['trend', `series-${s.slot}`, { primary: s.key === primaryKey }]"
    />
    <g v-for="r in primaryPoints" :key="r.review.nodeId">
      <circle
        :cx="xOf(r.review.index)"
        :cy="yOf(r.value)"
        :r="r.review.nodeId === currentId ? 5 : 3"
        :class="['dot', `series-${primarySlot}`, { current: r.review.nodeId === currentId }]"
      />
      <!-- クリックしやすいように縦に長い当たり判定 -->
      <rect
        :x="xOf(r.review.index) - hit / 2"
        y="0"
        :width="hit"
        :height="H"
        class="hit"
        @click="$emit('select', r.review.nodeId)"
      >
        <title>{{ title(r.review) }}</title>
      </rect>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { BLUNDER_LOSS, perspective, type MoveReview } from "@/components/replay/analysis";

/** 1 つの評価器の線。slot は色の番号（1〜4、選んだ順） */
export interface ChartSeries {
  key: string;
  label: string;
  slot: number;
  reviews: MoveReview[];
}

const props = defineProps<{
  series: ChartSeries[];
  /** 主の評価器（点・損失の棒・クリック判定を付ける） */
  primaryKey: string;
  /** 線の長さ（局面の数） */
  length: number;
  currentId: string;
}>();
defineEmits<{ (e: "select", nodeId: string): void }>();

const { t } = useI18n();
const W = 600;
const H = 120;
const PAD = 8;
const blunderLoss = BLUNDER_LOSS;

const xOf = (index: number) => PAD + (index / Math.max(1, props.length - 1)) * (W - PAD * 2);
const yOf = (value: number) => PAD + (1 - value) * (H - PAD * 2);
const hit = computed(() => Math.max(6, (W - PAD * 2) / Math.max(1, props.length - 1)));

const primarySeries = computed(() => props.series.find((s) => s.key === props.primaryKey));
const primarySlot = computed(() => primarySeries.value?.slot ?? 1);

// 基準は主の評価器で最初に手を指す人（全評価器で同じ基準にそろえる）。2 人の対局のときだけ形勢の線を引く
const ref = computed(
  () => primarySeries.value?.reviews[0]?.actor ?? props.series[0]?.reviews[0]?.actor ?? "",
);
const pointsOf = (reviews: MoveReview[]) =>
  perspective(reviews, ref.value) ?? reviews.map((review) => ({ review, value: review.best }));

const primaryPoints = computed(() => pointsOf(primarySeries.value?.reviews ?? []));
const drawOrder = computed(() =>
  [...props.series]
    .sort((a, b) => Number(a.key === props.primaryKey) - Number(b.key === props.primaryKey))
    .map((s) => ({
      ...s,
      path: (perspective(s.reviews, ref.value) ?? [])
        .map((p) => `${xOf(p.review.index)},${yOf(p.value)}`)
        .join(" "),
    }))
    .filter((s) => s.path),
);

const pct = (v: number | null) => (v === null ? "?" : `${Math.round(v * 100)}%`);
/** その手の評価を全評価器ぶん並べる（ホバーで出る） */
function title(review: MoveReview): string {
  const head = t("replay.analysis.pointTitle", {
    step: review.index + 1,
    actor: review.actor,
    best: pct(review.best),
    played: pct(review.played),
  });
  const others = props.series
    .filter((s) => s.key !== props.primaryKey)
    .map((s) => {
      const r = s.reviews.find((x) => x.index === review.index);
      return r
        ? t("replay.analysis.pointOther", {
            name: s.label,
            best: pct(r.best),
            played: pct(r.played),
          })
        : null;
    })
    .filter((line): line is string => line !== null);
  return [head, ...others].join("\n");
}
</script>

<style scoped>
/* 系列の色（既定パレットの categorical 1〜4: 青・オレンジ・アクア・黄）。ダークテーマは同じ色相の暗い面向けの段 */
.chart {
  --series-1: #2a78d6;
  --series-2: #eb6834;
  --series-3: #1baf7a;
  --series-4: #eda100;
  width: 100%;
  height: 120px;
  display: block;
}
:global(.v-theme--dark) .chart {
  --series-1: #3987e5;
  --series-2: #d95926;
  --series-3: #199e70;
  --series-4: #c98500;
}
.mid {
  stroke: rgba(var(--v-theme-on-surface), 0.25);
  stroke-dasharray: 4 4;
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}
.trend {
  fill: none;
  stroke-width: 1.5;
  stroke-opacity: 0.7;
  vector-effect: non-scaling-stroke;
}
.trend.primary {
  stroke-width: 2;
  stroke-opacity: 1;
}
.series-1 {
  stroke: var(--series-1);
  fill: var(--series-1);
}
.series-2 {
  stroke: var(--series-2);
  fill: var(--series-2);
}
.series-3 {
  stroke: var(--series-3);
  fill: var(--series-3);
}
.series-4 {
  stroke: var(--series-4);
  fill: var(--series-4);
}
polyline.trend {
  fill: none;
}
.dot {
  stroke: rgb(var(--v-theme-surface));
  stroke-width: 1;
}
.dot.current {
  fill: rgb(var(--v-theme-on-surface));
}
.loss {
  fill: rgba(var(--v-theme-on-surface), 0.35);
}
.loss.blunder {
  fill: rgb(var(--v-theme-error));
}
.hit {
  fill: transparent;
  cursor: pointer;
}
</style>
