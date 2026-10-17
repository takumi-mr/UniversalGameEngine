<template>
  <div class="an-report" data-testid="analysis-report">
    <ul v-if="report.notes.length > 0" class="an-notes">
      <li v-for="(note, i) in report.notes" :key="i" :class="`an-note--${note.level}`">
        {{ note.level === "warn" ? "⚠" : "ℹ" }} {{ noteText(note) }}
      </li>
    </ul>

    <!-- 複雑さ -->
    <section class="an-section">
      <h3>{{ t("analysis.complexity") }}</h3>
      <p class="pg-note">{{ t("analysis.complexity_help", { n: r.games }) }}</p>
      <div class="an-tiles">
        <div class="an-tile" :title="t('analysis.length_help')">
          <span class="an-tile-label">{{ t("analysis.length") }}</span>
          <strong>{{ num(r.length.mean) }}</strong>
          <small>{{ t("analysis.range", { lo: num(r.length.p10), hi: num(r.length.p90) }) }}</small>
        </div>
        <div class="an-tile" :title="t('analysis.branching_help')">
          <span class="an-tile-label">{{ t("analysis.branching") }}</span>
          <strong>{{ num(r.branching.mean) }}</strong>
          <small>{{ t("analysis.max", { v: num(r.branching.max) }) }}</small>
        </div>
        <div class="an-tile" :title="t('analysis.tree_help')">
          <span class="an-tile-label">{{ t("analysis.tree") }}</span>
          <strong
            >10<sup>{{ r.gameTreeLog10.mean.toFixed(1) }}</sup></strong
          >
          <small>{{ t("analysis.tree_sub") }}</small>
        </div>
        <div class="an-tile" :title="t('analysis.forced_help')">
          <span class="an-tile-label">{{ t("analysis.forced") }}</span>
          <strong>{{ pct(r.forcedRate) }}</strong>
          <small v-if="r.hiddenInformationRate > 0">
            {{ t("analysis.hidden", { rate: pct(r.hiddenInformationRate) }) }}
          </small>
        </div>
        <div class="an-tile" :title="t('analysis.positions_help')">
          <span class="an-tile-label">{{ t("analysis.positions") }}</span>
          <strong>{{ num(r.positions.distinct) }}</strong>
          <small>{{ t("analysis.visited", { n: num(r.positions.visited) }) }}</small>
        </div>
        <div class="an-tile" :title="t('analysis.speed_help')">
          <span class="an-tile-label">{{ t("analysis.speed") }}</span>
          <strong>{{ r.msPerMove.toFixed(2) }}</strong>
          <small>ms / {{ t("analysis.move") }}</small>
        </div>
      </div>
      <div class="an-charts">
        <BarChart :bars="histogramBars(r.length)" :caption="t('analysis.length_hist')" />
        <BarChart :bars="histogramBars(r.branching)" :caption="t('analysis.branching_hist')" />
        <BarChart :bars="curveBars" :caption="t('analysis.positions_curve')" />
      </div>
    </section>

    <!-- 公平さ -->
    <section class="an-section">
      <h3>{{ t("analysis.fairness") }}</h3>
      <h4>{{ t("analysis.fairness_random") }}</h4>
      <SeatBars :outcomes="r.outcomes" />
      <template v-if="report.mirror">
        <h4>{{ t("analysis.fairness_mirror", { n: report.mirror.games }) }}</h4>
        <SeatBars :outcomes="report.mirror.outcomes" />
      </template>
      <p class="pg-note">{{ t("analysis.fairness_help") }}</p>
    </section>

    <!-- 戦略性 -->
    <section class="an-section">
      <h3>{{ t("analysis.skill") }}</h3>
      <template v-if="report.skill">
        <div class="an-tiles">
          <div class="an-tile" :title="t('analysis.gain_help')">
            <span class="an-tile-label">{{ t("analysis.gain") }}</span>
            <strong>{{ signed(report.skill.gain) }}</strong>
            <small>
              [{{ signed(report.skill.gainCi[0]) }}, {{ signed(report.skill.gainCi[1]) }}]
            </small>
          </div>
          <div class="an-tile">
            <span class="an-tile-label">{{ t("analysis.mcts_score") }}</span>
            <strong>{{ report.skill.score.toFixed(2) }}</strong>
            <small>{{ t("analysis.vs_random", { v: report.skill.baseline.toFixed(2) }) }}</small>
          </div>
          <div
            v-if="report.choiceImpact && report.choiceImpact.decisions > 0"
            class="an-tile"
            :title="t('analysis.impact_help')"
          >
            <span class="an-tile-label">{{ t("analysis.impact") }}</span>
            <strong>{{ report.choiceImpact.impact.mean.toFixed(2) }}</strong>
            <small>
              {{ t("analysis.critical", { rate: pct(report.choiceImpact.criticalRate) }) }}
            </small>
          </div>
        </div>
        <p class="pg-note">
          {{
            t("analysis.skill_help", {
              n: report.skill.games,
              iterations: report.config.mctsIterations,
            })
          }}
        </p>
      </template>
      <p v-else class="pg-note">{{ t("analysis.skill_off") }}</p>
    </section>

    <!-- ゲーム固有の指標 -->
    <section v-if="metricRows.length > 0" class="an-section">
      <h3>{{ t("analysis.metrics") }}</h3>
      <table class="an-table">
        <thead>
          <tr>
            <th></th>
            <th>{{ t("analysis.phase_random") }}</th>
            <th v-if="report.skill">{{ t("analysis.phase_skill") }}</th>
            <th v-if="report.mirror">{{ t("analysis.phase_mirror") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in metricRows" :key="m.key">
            <th>{{ m.label }}</th>
            <td>{{ m.random }}</td>
            <td v-if="report.skill">{{ m.skill }}</td>
            <td v-if="report.mirror">{{ m.mirror }}</td>
          </tr>
        </tbody>
      </table>
      <p class="pg-note">{{ t("analysis.metrics_help") }}</p>
    </section>

    <p class="pg-note">
      {{
        t("analysis.footer", {
          seed: report.config.seed,
          s: (report.elapsedMs / 1000).toFixed(1),
          options: JSON.stringify(report.config.options),
        })
      }}
    </p>
  </div>
</template>

<script setup lang="ts">
// 解析の報告 1 つ（複雑さ・公平さ・戦略性・ゲーム固有の指標・知らせ）
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { AnalysisNote, GameAnalysisReport } from "@engine/shared/analysis/gameAnalysis";
import type { Distribution } from "@engine/shared/analysis/stats";
import BarChart from "@engine/extension-builder/playground/analysis/BarChart.vue";
import SeatBars from "@engine/extension-builder/playground/analysis/SeatBars.vue";
import {
  histogramBars,
  num,
  pct,
  pValue,
  signed,
} from "@engine/extension-builder/playground/analysis/format";

const props = defineProps<{ report: GameAnalysisReport }>();
const { t, te } = useI18n();

const r = computed(() => props.report.random);

const curveBars = computed(() =>
  r.value.positions.curve.map((p) => ({
    label: num(p.games),
    value: p.distinct,
    text: t("analysis.curve_point", { games: num(p.games), n: num(p.distinct) }),
  })),
);

const metricLabel = (key: string) => {
  const k = `games.${props.report.type}.analysis.${key}`;
  return te(k) ? t(k) : key;
};
const metricCell = (d: Distribution | undefined) =>
  d && d.n > 0 ? `${num(d.mean, 2)} (±${num(d.sd, 2)})` : "—";
const metricRows = computed(() => {
  const rep = props.report;
  const keys = new Set([
    ...Object.keys(rep.random.metrics),
    ...Object.keys(rep.skill?.metrics ?? {}),
    ...Object.keys(rep.mirror?.metrics ?? {}),
  ]);
  return [...keys].map((key) => ({
    key,
    label: metricLabel(key),
    random: metricCell(rep.random.metrics[key]),
    skill: metricCell(rep.skill?.metrics[key]),
    mirror: metricCell(rep.mirror?.metrics[key]),
  }));
});

function noteText(note: AnalysisNote): string {
  const p = { ...note.params };
  if (typeof p.p === "number") p.p = pValue(p.p);
  if (typeof p.rate === "number") p.rate = pct(p.rate);
  if (typeof p.gain === "number") p.gain = signed(p.gain);
  return t(`analysis.notes.${note.code}`, p);
}
</script>

<style scoped>
.an-report {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.an-section h3 {
  margin: 0 0 0.25rem;
  font-size: 1rem;
}
.an-section h4 {
  margin: 0.5rem 0 0.25rem;
  font-size: 0.85rem;
  font-weight: 600;
}
.an-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  gap: 0.5rem;
  margin: 0.5rem 0;
}
.an-tile {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  padding: 0.5rem 0.6rem;
  border: 1px solid var(--an-grid);
  border-radius: 8px;
}
.an-tile-label {
  font-size: 0.75rem;
  opacity: 0.75;
}
.an-tile strong {
  font-size: 1.3rem;
  font-variant-numeric: tabular-nums;
}
.an-tile small {
  font-size: 0.72rem;
  opacity: 0.7;
}
.an-charts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 0.75rem;
}
.an-notes {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.85rem;
}
.an-note--warn {
  color: #b45309;
}
.an-table {
  border-collapse: collapse;
  font-size: 0.85rem;
  font-variant-numeric: tabular-nums;
}
.an-table th,
.an-table td {
  padding: 0.2rem 0.6rem;
  border-bottom: 1px solid var(--an-grid);
  text-align: right;
}
.an-table th:first-child {
  text-align: left;
}
</style>
