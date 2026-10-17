<template>
  <div class="an" data-testid="analysis-panel">
    <p class="pg-note">{{ t("analysis.intro") }}</p>

    <form class="an-form" @submit.prevent="run">
      <label class="an-field">
        {{ t("analysis.games") }}
        <input
          v-model.number="form.games"
          type="number"
          min="1"
          max="100000"
          data-testid="an-games"
        />
      </label>
      <label class="an-field">
        {{ t("analysis.players") }}
        <input
          v-model.number="form.players"
          type="number"
          :min="ext.minPlayers"
          :max="ext.maxPlayers"
          :disabled="ext.minPlayers === ext.maxPlayers"
        />
      </label>
      <label class="an-field">
        {{ t("analysis.seed") }}
        <input v-model="form.seed" type="text" />
      </label>
      <label class="an-field">
        {{ t("analysis.max_steps") }}
        <input v-model.number="form.maxSteps" type="number" min="1" />
      </label>
      <label class="an-field" :title="t('analysis.skill_games_help')">
        {{ t("analysis.skill_games") }}
        <input v-model.number="form.skillGames" type="number" min="0" data-testid="an-skill" />
      </label>
      <label class="an-field" :title="t('analysis.mirror_games_help')">
        {{ t("analysis.mirror_games") }}
        <input v-model.number="form.mirrorGames" type="number" min="0" />
      </label>
      <label class="an-field">
        {{ t("analysis.iterations") }}
        <input
          v-model.number="form.iterations"
          type="number"
          min="1"
          :disabled="form.skillGames === 0 && form.mirrorGames === 0"
        />
      </label>

      <div class="an-sweep">
        <label class="pg-inline">
          <input
            v-model="form.sweepOn"
            type="checkbox"
            :disabled="sweepKeys.length === 0"
            data-testid="an-sweep-on"
          />
          {{ t("analysis.sweep") }}
        </label>
        <template v-if="form.sweepOn">
          <select v-model="form.sweepKey" data-testid="an-sweep-key" @change="suggest">
            <option v-for="key in sweepKeys" :key="key" :value="key">{{ optionLabel(key) }}</option>
          </select>
          <input
            v-model="form.sweepValues"
            type="text"
            class="an-sweep-values"
            :placeholder="t('analysis.sweep_values')"
            data-testid="an-sweep-values"
          />
        </template>
        <span v-else-if="sweepKeys.length === 0" class="pg-note">{{
          t("analysis.sweep_none")
        }}</span>
      </div>
      <p class="pg-note">{{ t("analysis.options_from_setup", { options: optionsText }) }}</p>

      <div class="pg-row">
        <button
          v-if="!running"
          type="submit"
          class="pg-btn pg-primary"
          :disabled="!buildReady"
          data-testid="an-run"
        >
          {{ t("analysis.run") }}
        </button>
        <button v-else type="button" class="pg-btn" data-testid="an-stop" @click="stop">
          {{ t("analysis.stop") }}
        </button>
        <progress v-if="running" :value="progress" max="1" class="an-progress" />
        <span v-if="running" class="pg-note">{{ progressText }}</span>
        <span class="pg-spacer" />
        <button v-if="result" type="button" class="pg-btn" @click="download">
          {{ t("analysis.download") }}
        </button>
      </div>
    </form>

    <p v-if="error" class="pg-ng" data-testid="an-error">{{ error }}</p>
    <p v-if="result && resultBuild !== build" class="pg-warn">
      {{ t("analysis.stale", { build: resultBuild }) }}
    </p>

    <!-- スイープ: 値ごとの比較 -->
    <section v-if="result?.kind === 'sweep'" class="an-sweep-result" data-testid="an-sweep-result">
      <div class="pg-row">
        <h3>{{ t("analysis.sweep_result", { key: optionLabel(result.report.key) }) }}</h3>
        <span class="pg-spacer" />
        <label class="pg-inline">
          {{ t("analysis.chart_metric") }}
          <select v-model="chartColumn">
            <option v-for="col in numericColumns" :key="col.id" :value="col.id">
              {{ col.label }}
            </option>
          </select>
        </label>
      </div>
      <BarChart :bars="sweepBars" :caption="chartCaption" />
      <div class="an-table-wrap">
        <table class="an-table">
          <thead>
            <tr>
              <th>{{ optionLabel(result.report.key) }}</th>
              <th v-for="col in columns" :key="col.id">{{ col.label }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(entry, i) in result.report.entries"
              :key="i"
              :class="{ 'an-row--on': selected === i }"
              @click="selected = i"
            >
              <th>
                {{ JSON.stringify(entry.value) }}
                <span v-if="entry.report.notes.some((n) => n.level === 'warn')" class="pg-warn"
                  >⚠</span
                >
              </th>
              <td v-for="col in columns" :key="col.id">{{ col.text(entry.report) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="pg-note">{{ t("analysis.sweep_pick") }}</p>
    </section>

    <ReportView v-if="shownReport" :report="shownReport" />
  </div>
</template>

<script setup lang="ts">
// 「解析」タブ: ゲームを自動で対局させ、複雑さ・公平さ・戦略性を数で出す。ルールの設定の 1 つを振って値ごとに比べられる。
// 計算は開発サーバー（Node）が、ホストのサーバーと同じ server/ のバンドルで行う（uge-ext analyze と同じ）。
import { computed, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { AnyGameExtension } from "@engine/sdk/ui";
import type { AnalyzeResult } from "@engine/extension-builder/analyze";
import { suggestSweepValues, type GameAnalysisReport } from "@engine/shared/analysis/gameAnalysis";
import BarChart from "@engine/extension-builder/playground/analysis/BarChart.vue";
import ReportView from "@engine/extension-builder/playground/analysis/ReportView.vue";
import {
  downloadJson,
  requestAnalysis,
} from "@engine/extension-builder/playground/analysis/client";
import { num, pct, pValue, signed } from "@engine/extension-builder/playground/analysis/format";

const props = defineProps<{
  ext: AnyGameExtension;
  /** 対局の設定の席の数（解析の人数の初期値） */
  players: number;
  /** 対局の設定の「ルールの設定」（解析もこれで行う。スイープのキーだけ上書きする） */
  options: Record<string, unknown>;
  /** 今のビルドの番号（null ならまだ） */
  build: number | null;
}>();
const { t, te } = useI18n();

const form = reactive({
  games: 200,
  players: props.players,
  seed: "analysis",
  maxSteps: 1000,
  skillGames: 0,
  mirrorGames: 0,
  iterations: 200,
  sweepOn: false,
  sweepKey: "",
  sweepValues: "",
});

const running = ref(false);
const progress = ref(0);
const progressText = ref("");
const error = ref<string | null>(null);
const result = ref<AnalyzeResult | null>(null);
const resultBuild = ref<number | null>(null);
const selected = ref(0);
let controller: AbortController | null = null;

const buildReady = computed(() => props.build !== null);
const optionsText = computed(() => JSON.stringify(props.options));
const optionLabel = (key: string) => {
  const k = `games.${props.ext.type}.options.${key}.label`;
  return te(k) ? t(k) : key;
};

// 振れるキー: 入力欄の部品を持つ createOptions（部屋作成画面に出さない hidden も。ステージ番号などを比べられる）
const sweepKeys = computed(() =>
  Object.entries(props.ext.createOptions ?? {})
    .filter(([, v]) => v.field)
    .map(([key]) => key),
);

function suggest() {
  const field = props.ext.createOptions?.[form.sweepKey]?.field;
  form.sweepValues = field
    ? suggestSweepValues(field)
        .map((v) => JSON.stringify(v))
        .join(", ")
    : "";
}

watch(
  () => props.ext.type,
  () => {
    form.players = props.players;
    form.sweepOn = false;
    form.sweepKey = sweepKeys.value[0] ?? "";
    suggest();
    result.value = null;
  },
  { immediate: true },
);
// 対局の設定の席を増減したら、解析の人数も合わせる
watch(
  () => props.players,
  (n) => (form.players = n),
);

/** 「1, 2, hard」のような入力を値にする（JSON として読めればその値） */
function parseValues(text: string): unknown[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => {
      try {
        return JSON.parse(s) as unknown;
      } catch {
        return s;
      }
    });
}

async function run() {
  controller?.abort();
  controller = new AbortController();
  running.value = true;
  progress.value = 0;
  progressText.value = "";
  error.value = null;
  const sweep =
    form.sweepOn && form.sweepKey
      ? { key: form.sweepKey, values: parseValues(form.sweepValues) }
      : undefined;
  try {
    const response = await requestAnalysis(
      {
        type: props.ext.type,
        config: {
          games: form.games,
          players: form.players,
          seed: form.seed,
          maxSteps: form.maxSteps,
          skillGames: form.skillGames,
          mirrorGames: form.mirrorGames,
          mctsIterations: form.iterations,
          options: { ...props.options },
        },
        ...(sweep ? { sweep } : {}),
      },
      {
        signal: controller.signal,
        onProgress: (p) => {
          progress.value = p.fraction;
          progressText.value = t("analysis.progress", {
            phase: t(`analysis.phase_${p.phase}`),
            done: p.done,
            total: p.total,
          });
        },
      },
    );
    result.value = response.result;
    resultBuild.value = response.build;
    selected.value = 0;
  } catch (err) {
    if (!(err instanceof DOMException && err.name === "AbortError")) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    running.value = false;
  }
}

function stop() {
  controller?.abort();
}

function download() {
  const r = result.value;
  if (!r) return;
  const name =
    r.kind === "single"
      ? `analysis-${r.report.type}-${r.report.config.seed}.json`
      : `analysis-${r.report.type}-sweep-${r.report.key}.json`;
  downloadJson(name, r.report);
}

const shownReport = computed<GameAnalysisReport | null>(() => {
  const r = result.value;
  if (!r) return null;
  return r.kind === "single" ? r.report : (r.report.entries[selected.value]?.report ?? null);
});

// --- スイープの表とグラフ ---

interface Column {
  id: string;
  label: string;
  text: (r: GameAnalysisReport) => string;
  /** グラフに出せる数（無ければ出さない） */
  value?: (r: GameAnalysisReport) => number | undefined;
}

const columns = computed<Column[]>(() => {
  const r = result.value;
  if (r?.kind !== "sweep") return [];
  const reports = r.report.entries.map((e) => e.report);
  const list: Column[] = [
    {
      id: "length",
      label: t("analysis.length"),
      text: (x) => num(x.random.length.mean),
      value: (x) => x.random.length.mean,
    },
    {
      id: "branching",
      label: t("analysis.branching"),
      text: (x) => num(x.random.branching.mean),
      value: (x) => x.random.branching.mean,
    },
    {
      id: "tree",
      label: t("analysis.tree_log"),
      text: (x) => x.random.gameTreeLog10.mean.toFixed(1),
      value: (x) => x.random.gameTreeLog10.mean,
    },
    {
      id: "seat1",
      label: t("analysis.seat1_win"),
      text: (x) => pct(x.random.outcomes.seats[0]?.winRate ?? 0),
      value: (x) => x.random.outcomes.seats[0]?.winRate,
    },
    {
      id: "draw",
      label: t("analysis.draw"),
      text: (x) => pct(x.random.outcomes.drawRate),
      value: (x) => x.random.outcomes.drawRate,
    },
    {
      id: "balance",
      label: t("analysis.balance"),
      text: (x) => (x.random.outcomes.seatBalance ? pValue(x.random.outcomes.seatBalance.p) : "—"),
    },
  ];
  if (reports.some((x) => x.skill)) {
    list.push({
      id: "gain",
      label: t("analysis.gain"),
      text: (x) => (x.skill ? signed(x.skill.gain) : "—"),
      value: (x) => x.skill?.gain,
    });
  }
  if (reports.some((x) => x.mirror)) {
    list.push(
      {
        id: "mirror_seat1",
        label: t("analysis.mirror_seat1"),
        text: (x) => (x.mirror ? pct(x.mirror.outcomes.seats[0]?.winRate ?? 0) : "—"),
        value: (x) => x.mirror?.outcomes.seats[0]?.winRate,
      },
      {
        id: "mirror_draw",
        label: t("analysis.mirror_draw"),
        text: (x) => (x.mirror ? pct(x.mirror.outcomes.drawRate) : "—"),
        value: (x) => x.mirror?.outcomes.drawRate,
      },
    );
  }
  if (reports.some((x) => x.choiceImpact && x.choiceImpact.decisions > 0)) {
    list.push({
      id: "impact",
      label: t("analysis.impact"),
      text: (x) => (x.choiceImpact?.decisions ? x.choiceImpact.impact.mean.toFixed(2) : "—"),
      value: (x) => (x.choiceImpact?.decisions ? x.choiceImpact.impact.mean : undefined),
    });
  }
  const metricKeys = [...new Set(reports.flatMap((x) => Object.keys(x.random.metrics)))];
  for (const key of metricKeys) {
    const k = `games.${r.report.type}.analysis.${key}`;
    list.push({
      id: `metric:${key}`,
      label: te(k) ? t(k) : key,
      text: (x) => (x.random.metrics[key] ? num(x.random.metrics[key]!.mean, 2) : "—"),
      value: (x) => x.random.metrics[key]?.mean,
    });
  }
  return list;
});

const numericColumns = computed(() => columns.value.filter((c) => c.value));
const chartColumn = ref("length");
const chart = computed(
  () => numericColumns.value.find((c) => c.id === chartColumn.value) ?? numericColumns.value[0],
);
const chartCaption = computed(() => chart.value?.label ?? "");
const sweepBars = computed(() => {
  const r = result.value;
  const col = chart.value;
  if (r?.kind !== "sweep" || !col) return [];
  return r.report.entries.map((e) => ({
    label: JSON.stringify(e.value),
    value: col.value!(e.report) ?? 0,
    text: col.text(e.report),
  }));
});
</script>

<style scoped>
.an {
  /* 解析のグラフの色（1 系列なので 1 色。明るさは画面の配色に合わせる） */
  --an-mark: #2563eb;
  --an-mark-strong: #1d4ed8;
  --an-grid: rgba(127, 127, 127, 0.3);
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
@media (prefers-color-scheme: dark) {
  .an {
    --an-mark: #60a5fa;
    --an-mark-strong: #93c5fd;
  }
}
.an-form {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 0.5rem 0.75rem;
  align-items: end;
}
.an-form > .pg-row,
.an-form > .pg-note,
.an-sweep {
  grid-column: 1 / -1;
}
.an-field {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  font-size: 0.85rem;
}
.an-sweep {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}
.an-sweep-values {
  flex: 1;
  min-width: 10rem;
}
.an-progress {
  width: 10rem;
}
.an-sweep-result h3 {
  margin: 0;
  font-size: 1rem;
}
.an-table-wrap {
  overflow-x: auto;
}
.an-table {
  border-collapse: collapse;
  font-size: 0.85rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.an-table th,
.an-table td {
  padding: 0.25rem 0.6rem;
  border-bottom: 1px solid var(--an-grid);
  text-align: right;
}
.an-table tbody tr {
  cursor: pointer;
}
.an-table tbody tr:hover,
.an-row--on {
  background: rgba(37, 99, 235, 0.12);
}
.an-table th:first-child {
  text-align: left;
}
</style>
