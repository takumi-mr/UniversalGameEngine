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
    <!-- 形勢（基準のプレイヤーから見た勝率） -->
    <polyline v-if="path" :points="path" class="trend" />
    <g v-for="r in plotted" :key="r.review.nodeId">
      <!-- 悪手の損失（バーの長さ = 勝率の下がり幅） -->
      <rect
        v-if="r.review.loss !== null && r.review.loss > 0.01"
        :x="xOf(r.review.index) - 2"
        :y="H - PAD - r.review.loss * (H - PAD * 2)"
        width="4"
        :height="r.review.loss * (H - PAD * 2)"
        :class="['loss', { blunder: r.review.loss >= blunderLoss }]"
      />
      <circle
        :cx="xOf(r.review.index)"
        :cy="yOf(r.value)"
        :r="r.review.nodeId === currentId ? 5 : 3"
        :class="['dot', { current: r.review.nodeId === currentId }]"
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
        <title>{{ title(r) }}</title>
      </rect>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { BLUNDER_LOSS, perspective, type MoveReview } from "@/components/replay/analysis";

const props = defineProps<{
  reviews: MoveReview[];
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

// 基準は最初に手を指す人。2 人の対局のときだけ形勢の線を引く
const ref = computed(() => props.reviews[0]?.actor ?? "");
const points = computed(() => perspective(props.reviews, ref.value));
const plotted = computed(
  () => points.value ?? props.reviews.map((review) => ({ review, value: review.best })),
);
const path = computed(() =>
  points.value ? points.value.map((p) => `${xOf(p.review.index)},${yOf(p.value)}`).join(" ") : "",
);

const pct = (v: number) => `${Math.round(v * 100)}%`;
function title(r: { review: MoveReview; value: number }): string {
  const { review } = r;
  return t("replay.analysis.pointTitle", {
    step: review.index + 1,
    actor: review.actor,
    best: pct(review.best),
    played: review.played === null ? "?" : pct(review.played),
  });
}
</script>

<style scoped>
.chart {
  width: 100%;
  height: 120px;
  display: block;
}
.mid {
  stroke: rgba(var(--v-theme-on-surface), 0.25);
  stroke-dasharray: 4 4;
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}
.trend {
  fill: none;
  stroke: rgb(var(--v-theme-primary));
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}
.dot {
  fill: rgb(var(--v-theme-primary));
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
