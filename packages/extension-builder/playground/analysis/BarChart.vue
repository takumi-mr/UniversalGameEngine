<template>
  <figure class="an-bars">
    <figcaption v-if="caption">{{ caption }}</figcaption>
    <svg :viewBox="`0 0 ${W} ${H + 16}`" role="img" :aria-label="caption" class="an-bars-svg">
      <line class="an-axis" x1="0" :x2="W" :y1="H" :y2="H" />
      <g v-for="(bar, i) in bars" :key="i" class="an-bar-hit">
        <!-- 当たり判定は棒より広く（列全体） -->
        <rect :x="i * slot" y="0" :width="slot" :height="H" fill="transparent">
          <title>{{ bar.label }}: {{ bar.text }}</title>
        </rect>
        <path :d="barPath(i, bar.value)" class="an-bar">
          <title>{{ bar.label }}: {{ bar.text }}</title>
        </path>
      </g>
      <text
        v-for="(bar, i) in bars"
        v-show="showLabel(i)"
        :key="`l${i}`"
        :x="i * slot + slot / 2"
        :y="H + 12"
        class="an-tick"
        text-anchor="middle"
      >
        {{ bar.label }}
      </text>
    </svg>
  </figure>
</template>

<script setup lang="ts">
// 1 系列の縦棒（ヒストグラム・スイープの値ごとの比較）。色は 1 つで、値はホバー（title）で出す
import { computed } from "vue";

const props = defineProps<{
  bars: { label: string; value: number; text: string }[];
  caption?: string;
}>();

const W = 300;
const H = 72;
const GAP = 2;
const slot = computed(() => W / Math.max(1, props.bars.length));
const max = computed(() => Math.max(0, ...props.bars.map((b) => b.value)) || 1);

/** 上の角だけを丸めた棒（下は基準線に付ける） */
function barPath(i: number, value: number): string {
  const w = Math.max(1, slot.value - GAP);
  const x = i * slot.value + GAP / 2;
  const h = (Math.max(0, value) / max.value) * (H - 2);
  if (h <= 0) return "";
  const r = Math.min(4, w / 2, h);
  const y = H - h;
  return `M${x},${H} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${H} Z`;
}

/** 目盛りの文字は重ならない間隔だけ出す */
function showLabel(i: number): boolean {
  const n = props.bars.length;
  const every = Math.ceil(n / 8);
  return i % every === 0;
}
</script>

<style scoped>
.an-bars {
  margin: 0;
}
.an-bars figcaption {
  font-size: 0.8rem;
  opacity: 0.75;
  margin-bottom: 0.2rem;
}
.an-bars-svg {
  width: 100%;
  height: auto;
  max-height: 140px;
  overflow: visible;
}
.an-bar {
  fill: var(--an-mark);
}
.an-bar-hit:hover .an-bar {
  fill: var(--an-mark-strong);
}
.an-axis {
  stroke: var(--an-grid);
  stroke-width: 1;
}
.an-tick {
  font-size: 9px;
  fill: currentColor;
  opacity: 0.6;
}
</style>
