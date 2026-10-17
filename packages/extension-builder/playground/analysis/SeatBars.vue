<template>
  <div class="an-seats">
    <div v-for="s in outcomes.seats" :key="s.seat" class="an-seat-row">
      <span class="an-seat-label">{{ t("analysis.seat", { n: s.seat + 1 }) }}</span>
      <svg
        viewBox="0 0 200 14"
        preserveAspectRatio="none"
        class="an-seat-svg"
        role="img"
        :aria-label="`${t('analysis.seat', { n: s.seat + 1 })}: ${pct(s.winRate)}`"
      >
        <title>{{ tooltip(s) }}</title>
        <rect x="0" y="3" width="200" height="8" rx="1.5" ry="4" class="an-track" />
        <rect
          x="0"
          y="3"
          :width="Math.max(0, s.winRate * 200)"
          height="8"
          rx="1.5"
          ry="4"
          class="an-fill"
        />
        <!-- 95% 信頼区間 -->
        <line :x1="s.winRateCi[0] * 200" :x2="s.winRateCi[1] * 200" y1="7" y2="7" class="an-ci" />
        <line :x1="s.winRateCi[0] * 200" :x2="s.winRateCi[0] * 200" y1="3" y2="11" class="an-ci" />
        <line :x1="s.winRateCi[1] * 200" :x2="s.winRateCi[1] * 200" y1="3" y2="11" class="an-ci" />
        <!-- 全席が同じだけ勝つときの勝率（引き分けを除いた等分） -->
        <line :x1="even * 200" :x2="even * 200" y1="0" y2="14" class="an-even" />
      </svg>
      <span class="an-seat-value">{{ pct(s.winRate) }}</span>
    </div>
    <p class="pg-note">
      {{ t("analysis.draws", { rate: pct(outcomes.drawRate) }) }}
      <template v-if="outcomes.seatBalance">
        · {{ t("analysis.balance_p", { p: pValue(outcomes.seatBalance.p) }) }}
      </template>
      <template v-if="outcomes.unfinished > 0">
        · {{ t("analysis.unfinished_n", { n: outcomes.unfinished }) }}
      </template>
    </p>
  </div>
</template>

<script setup lang="ts">
// 席ごとの勝率（横棒）と 95% 信頼区間（ひげ）。縦の点線は、全席が同じだけ勝つときの勝率
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { OutcomeStats, SeatOutcome } from "@engine/shared/analysis/gameAnalysis";
import { pct, pValue } from "@engine/extension-builder/playground/analysis/format";

const props = defineProps<{ outcomes: OutcomeStats }>();
const { t } = useI18n();

const even = computed(() => {
  const o = props.outcomes;
  if (o.seats.length === 0) return 0;
  return o.seats.length === 1 ? 0 : (1 - o.drawRate) / o.seats.length;
});

const tooltip = (s: SeatOutcome) =>
  `${t("analysis.seat", { n: s.seat + 1 })}: ${pct(s.winRate)} ` +
  `[${pct(s.winRateCi[0])}–${pct(s.winRateCi[1])}] · ${t("analysis.wins_n", { n: s.wins })}`;
</script>

<style scoped>
.an-seat-row {
  display: grid;
  grid-template-columns: 3.5rem 1fr 3.5rem;
  align-items: center;
  gap: 0.5rem;
}
.an-seat-label,
.an-seat-value {
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
}
.an-seat-value {
  text-align: right;
}
.an-seat-svg {
  width: 100%;
  height: 14px;
}
.an-track {
  fill: var(--an-grid);
}
.an-fill {
  fill: var(--an-mark);
}
.an-ci,
.an-even {
  vector-effect: non-scaling-stroke;
}
.an-ci {
  stroke: currentColor;
  stroke-width: 1.5;
  opacity: 0.7;
}
.an-even {
  stroke: currentColor;
  stroke-width: 1;
  stroke-dasharray: 2 2;
  opacity: 0.5;
}
</style>
