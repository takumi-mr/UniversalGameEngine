<template>
  <div class="branch-replay">
    <div class="view-area">
      <slot
        :state="currentNode.state"
        :current-action="currentNode.action"
        :step="currentNode.depth"
        :my-player-id="boardPlayerId"
        :on-action="onBoardAction"
      ></slot>
    </div>

    <div class="controls">
      <div class="slider-row">
        <span class="step-label">{{ position }} / {{ line.length - 1 }}</span>
        <input
          v-model.number="position"
          type="range"
          min="0"
          :max="line.length - 1"
          class="scrub-slider"
          @input="pause"
        />
        <v-chip v-if="!currentNode.mainline" size="x-small" color="warning" variant="flat">
          {{ $t("replay.branch") }}
        </v-chip>
      </div>

      <div class="buttons-row">
        <v-btn icon="mdi-skip-previous" variant="text" :disabled="position === 0" @click="go(0)" />
        <v-btn
          icon="mdi-step-backward"
          variant="text"
          :disabled="position === 0"
          @click="go(position - 1)"
        />
        <v-btn
          :icon="isPlaying ? 'mdi-pause' : 'mdi-play'"
          color="primary"
          variant="flat"
          class="play-btn"
          @click="togglePlay"
        />
        <v-btn
          icon="mdi-step-forward"
          variant="text"
          :disabled="position >= line.length - 1"
          @click="go(position + 1)"
        />
        <v-btn
          icon="mdi-skip-next"
          variant="text"
          :disabled="position >= line.length - 1"
          @click="go(line.length - 1)"
        />
        <select v-model.number="speedMs" class="speed" :aria-label="$t('replay.speed')">
          <option :value="2000">0.5x</option>
          <option :value="1000">1x</option>
          <option :value="500">2x</option>
          <option :value="250">4x</option>
        </select>
      </div>

      <!-- 時間旅行: この局面から別の手を指す -->
      <div class="branch-row">
        <v-switch
          v-model="exploring"
          :label="$t('replay.explore')"
          density="compact"
          hide-details
          color="primary"
        />
        <template v-if="exploring">
          <select
            v-if="actors.length > 1"
            v-model="seatChoice"
            class="speed"
            :aria-label="$t('replay.seat')"
          >
            <option v-for="a in actors" :key="a" :value="a">{{ a }}</option>
          </select>
          <span v-else-if="seat" class="seat-label">{{
            $t("replay.turnOf", { player: seat })
          }}</span>
          <v-btn
            size="small"
            variant="tonal"
            prepend-icon="mdi-robot"
            :loading="thinking"
            :disabled="!seat || thinking"
            @click="playAi"
          >
            {{ $t("replay.aiMove") }}
          </v-btn>
          <span v-if="finished" class="seat-label">{{ $t("replay.finished") }}</span>
        </template>
        <v-spacer />
        <v-btn size="small" variant="text" prepend-icon="mdi-download" @click="exportBranches">
          {{ $t("replay.export") }}
        </v-btn>
        <v-btn size="small" variant="text" prepend-icon="mdi-upload" @click="importInput?.click()">
          {{ $t("replay.import") }}
        </v-btn>
        <input ref="importInput" type="file" accept=".json" class="d-none" @change="onImportFile" />
      </div>
      <div v-if="notice" class="notice" role="status">{{ notice }}</div>

      <!-- AI による解析: 手ごとの評価と悪手 -->
      <div class="analysis">
        <div class="analysis-head">
          <v-btn
            size="small"
            variant="tonal"
            prepend-icon="mdi-chart-line"
            :loading="analyzing"
            :disabled="!recordId || analyzing"
            @click="runAnalysis"
          >
            {{ $t("replay.analysis.run") }}
          </v-btn>
          <!-- 評価器: 内蔵の探索 AI か、評価を受け付けている登録済みボット（AlphaZero など） -->
          <select
            v-if="recordId && evaluatorBots.length"
            v-model="evaluator"
            class="speed"
            :disabled="analyzing"
            :aria-label="$t('replay.analysis.evaluator')"
          >
            <option value="builtin">{{ $t("replay.analysis.builtin") }}</option>
            <option v-for="b in evaluatorBots" :key="b.id" :value="`bot:${b.id}`">
              🤖 {{ b.name }}
            </option>
          </select>
          <span v-if="!recordId" class="seat-label">{{ $t("replay.analysis.needsServer") }}</span>
          <span v-else-if="analyzing" class="seat-label">
            {{ $t("replay.analysis.progress", { done: analyzedCount, total: analysisTotal }) }}
          </span>
          <span v-else-if="reviews.length" class="seat-label">
            {{ $t("replay.analysis.blunders", { count: blunderCount }) }}
          </span>
          <span v-if="analysisNotice" class="notice">{{ analysisNotice }}</span>
        </div>
        <AnalysisChart
          v-if="reviews.length"
          :reviews="reviews"
          :length="line.length"
          :current-id="currentId"
          @select="select"
        />
        <ul v-if="candidates.length" class="candidates">
          <li
            v-for="c in candidates"
            :key="c.key"
            :class="{ played: c.played }"
            @click="playCandidate(c.move.action)"
          >
            <span class="mono">{{ actionText(c.move.action) }}</span>
            <span class="cand-value">{{ Math.round(c.move.value * 100) }}%</span>
            <span class="cand-visits">{{ c.move.visits }}</span>
            <v-icon v-if="c.played" size="x-small" icon="mdi-check" />
          </li>
        </ul>
        <div v-if="reviews.length" class="seat-label">
          {{
            evaluator === "builtin"
              ? $t("replay.analysis.disclaimer")
              : $t("replay.analysis.botDisclaimer", { name: evaluatorName })
          }}
        </div>
      </div>

      <!-- 局面の情報 -->
      <div class="info">
        <span class="info-item">#{{ currentNode.depth }}</span>
        <span v-if="currentNode.action" class="info-item mono">
          {{ currentNode.action.playerId ?? "" }} {{ actionText(currentNode.action) }}
        </span>
        <span v-else class="info-item">{{ $t("replay.start") }}</span>
        <span v-if="currentNode.state.message" class="info-item">
          {{ currentNode.state.message }}
        </span>
      </div>

      <!-- 分岐の木: 本線と分岐の列。ノードをクリックでその局面へ -->
      <div class="tree" :aria-label="$t('replay.tree')">
        <div v-for="lane in lanes" :key="lane.key" class="lane">
          <span class="lane-label">
            {{ lane.forkDepth === null ? $t("replay.mainline") : `↳ #${lane.forkDepth}` }}
          </span>
          <button
            v-for="n in lane.nodes"
            :key="n.id"
            type="button"
            class="node"
            :class="{
              current: n.id === currentId,
              onLine: lineSet.has(n.id),
              branch: !n.mainline,
            }"
            :title="n.action ? actionText(n.action) : $t('replay.start')"
            @click="select(n.id)"
          >
            {{ n.depth }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// 分岐リプレイ（時間旅行）の画面。ReplayTree（packages/shared/replay）で記録の本線を局面の木にし、
// 任意の局面から別の手（人が盤面で指す / AI に指させる）を指して分岐を作る。分岐はファイルに書き出せる。
// 盤面はスロットで受け取り、分岐中だけ手番のプレイヤーとして操作できる（全席を 1 人で動かす検討用）。
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { BaseGameAction, BaseGameState, GameRecord, GameRuleset } from "@engine/sdk";
import { gameRegistry } from "@engine/extension-host";
import {
  ReplayTree,
  actionKey,
  type ReplayBranchesJson,
  type ReplayNode,
} from "@engine/shared/replay/ReplayTree";
import type { ReplayStepEvent } from "@/components/replayEvents";
import AnalysisChart from "@/components/replay/AnalysisChart.vue";
import {
  BLUNDER_LOSS,
  positionOf,
  reviewLine,
  type PositionResult,
} from "@/components/replay/analysis";
import { API_BASE_URL } from "@/config";
import { useAuthStore } from "@/store/auth";
import { useBotStore, type BotView } from "@/store/bots";

type Node = ReplayNode<BaseGameState, BaseGameAction>;

const props = defineProps<{
  record: GameRecord<BaseGameState, BaseGameAction>;
  ruleset: GameRuleset<BaseGameState, BaseGameAction>;
  gameType: string;
  rulesVersion?: string;
  /** サーバーにある記録の id。あれば AI による解析ができる（アップロードしたファイルは解析できない） */
  recordId?: string;
  playSpeedMs?: number;
}>();
const emit = defineEmits<{ (e: "step", ev: ReplayStepEvent): void }>();

const { t } = useI18n();

const tree = shallowRef(new ReplayTree(props.ruleset, props.record));
// 木に分岐を足したときに computed を作り直すための版
const treeVersion = ref(0);
const currentId = ref(tree.value.rootId);
// 表示中の「線」の終点。線 = 根からここまでの道（スクラブバーはこの線の上を動く）
const leafId = ref(descend(tree.value.rootId));
const notice = ref("");
const exploring = ref(false);
const seatChoice = ref<string | null>(null);
const thinking = ref(false);
const importInput = ref<HTMLInputElement | null>(null);

const isPlaying = ref(false);
// 速度の選択肢（1 手あたりの ms）。渡された速度は一番近い選択肢に合わせる（選択欄が空にならないように）
const SPEEDS = [2000, 1000, 500, 250];
const speedMs = ref(
  SPEEDS.reduce((a, b) =>
    Math.abs(b - (props.playSpeedMs ?? 1000)) < Math.abs(a - (props.playSpeedMs ?? 1000)) ? b : a,
  ),
);
let timer: number | null = null;

/** id から先頭の子（本線優先）をたどった終点 */
function descend(id: string): string {
  let cur = id;
  for (;;) {
    const kids = tree.value.children(cur);
    if (kids.length === 0) return cur;
    cur = kids[0].id;
  }
}

const currentNode = computed<Node>(() => {
  void treeVersion.value;
  return tree.value.node(currentId.value);
});
const line = computed<Node[]>(() => {
  void treeVersion.value;
  return tree.value.path(leafId.value);
});
const lineSet = computed(() => new Set(line.value.map((n) => n.id)));

const position = computed({
  get: () =>
    Math.max(
      0,
      line.value.findIndex((n) => n.id === currentId.value),
    ),
  set: (i: number) => go(i),
});

function go(index: number): void {
  const i = Math.max(0, Math.min(index, line.value.length - 1));
  setCurrent(line.value[i].id);
}

function select(id: string): void {
  pause();
  if (!lineSet.value.has(id)) leafId.value = descend(id);
  setCurrent(id);
}

function setCurrent(id: string): void {
  const prev = tree.value.node(currentId.value);
  currentId.value = id;
  const node = tree.value.node(id);
  emit("step", { step: node.depth, prevStep: prev.depth, state: node.state, action: node.action });
}

// --- 木の表示 ---
interface Lane {
  key: string;
  forkDepth: number | null;
  nodes: Node[];
}
const lanes = computed<Lane[]>(() => {
  void treeVersion.value;
  const t0 = tree.value;
  const out: Lane[] = [];
  const walk = (startId: string, forkDepth: number | null) => {
    const nodes: Node[] = [];
    for (let id: string | undefined = startId; id; ) {
      const n = t0.node(id);
      nodes.push(n);
      const kids = t0.children(id);
      kids.slice(1).forEach((k) => pending.push([k.id, n.depth]));
      id = kids[0]?.id;
    }
    out.push({ key: startId, forkDepth, nodes });
  };
  const pending: [string, number][] = [];
  walk(t0.rootId, null);
  while (pending.length) {
    const [id, depth] = pending.shift()!;
    walk(id, depth);
  }
  return out;
});

// --- 再生 ---
function play(): void {
  if (position.value >= line.value.length - 1) go(0);
  isPlaying.value = true;
  timer = window.setInterval(() => {
    if (position.value < line.value.length - 1) go(position.value + 1);
    else pause();
  }, speedMs.value);
}
function pause(): void {
  isPlaying.value = false;
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}
function togglePlay(): void {
  if (isPlaying.value) pause();
  else play();
}
watch(speedMs, () => {
  if (isPlaying.value) {
    pause();
    play();
  }
});
onUnmounted(pause);

// --- 時間旅行 ---
const actors = computed(() => {
  void treeVersion.value;
  return tree.value.actors(currentId.value);
});
const seat = computed(() => {
  if (seatChoice.value && actors.value.includes(seatChoice.value)) return seatChoice.value;
  return actors.value[0] ?? null;
});
const finished = computed(() => currentNode.value.state.status === "FINISHED");
// 探索中は手番の人として盤面を操作できる。それ以外は観戦者
const boardPlayerId = computed(() => (exploring.value && seat.value ? seat.value : "SPECTATOR"));

watch(exploring, (on) => {
  if (on) pause();
  notice.value = "";
});

/** 指した手で currentId の子ノードを作り（あれば移り）、そこへ進む */
function playAction(action: BaseGameAction): boolean {
  pause();
  const result = tree.value.play(currentId.value, action);
  if (!result.ok || !result.node) {
    notice.value = t("replay.illegal");
    return false;
  }
  notice.value = result.existing ? t("replay.existingMove") : "";
  treeVersion.value++;
  // 子が本線の続きなら線は変えず、分岐なら分岐の先端までを線にする
  leafId.value = descend(result.node.id);
  setCurrent(result.node.id);
  return true;
}

function onBoardAction(action: BaseGameAction): void {
  if (!exploring.value || !seat.value) return;
  playAction({ ...action, playerId: action.playerId ?? seat.value });
}

async function playAi(): Promise<void> {
  const playerId = seat.value;
  const def = gameRegistry.resolveDefinition(props.gameType, props.rulesVersion ?? undefined);
  if (!playerId || !def) return;
  thinking.value = true;
  notice.value = "";
  try {
    const { createSearchPlayer } = await import("@engine/shared/ai/createSearchPlayer");
    const view = tree.value.aiView(currentId.value, playerId);
    const legal = tree.value.legalActions(currentId.value, playerId);
    const { player } = createSearchPlayer(def, "mcts", playerId, view.hidden, {
      timeLimitMs: 700,
    });
    const move = await player.computeNextMove(view.state, legal, {
      hiddenInformation: view.hidden,
    });
    if (!move) notice.value = t("replay.noMove");
    else playAction({ ...move, playerId });
  } catch (err) {
    notice.value = err instanceof Error ? err.message : String(err);
  } finally {
    thinking.value = false;
  }
}

// --- 書き出し・読み込み ---
function exportBranches(): void {
  const blob = new Blob([JSON.stringify(tree.value.toJSON(), null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${props.record.gameId || "replay"}-branches.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function onImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const json = JSON.parse(await file.text()) as ReplayBranchesJson;
    if (typeof json.mainlineLength !== "number" || !Array.isArray(json.branches)) {
      throw new Error(t("replay.invalidBranches"));
    }
    const { restored, skipped } = tree.value.restore(json);
    treeVersion.value++;
    notice.value = t("replay.imported", { restored, skipped });
  } catch (err) {
    notice.value = err instanceof Error ? err.message : String(err);
  }
}

// --- 解析（局面ごとの AI 評価） ---
const ANALYZE_CHUNK = 16;
const results = shallowRef(new Map<string, PositionResult>());
const analyzing = ref(false);
const analyzedCount = ref(0);
const analysisTotal = ref(0);
const analysisNotice = ref("");
let analysisGeneration = 0;

// 評価器（"builtin" か "bot:<id>"）。評価器を変えたら、前の評価器の結果は捨てる
const evaluator = ref("builtin");
const evaluatorBots = ref<BotView[]>([]);
const evaluatorName = computed(
  () => evaluatorBots.value.find((b) => `bot:${b.id}` === evaluator.value)?.name ?? "",
);
watch(evaluator, () => {
  analysisGeneration++;
  analyzing.value = false;
  results.value = new Map();
  analysisNotice.value = "";
});

/** 評価器に選べるボット（このゲームに対応し、評価を受け付けて待ち受けているもの） */
async function loadEvaluatorBots(): Promise<void> {
  if (!props.recordId) return;
  try {
    const bots = await useBotStore().fetchAvailable(props.gameType);
    evaluatorBots.value = bots.filter((b) => b.online && b.evaluator);
  } catch {
    evaluatorBots.value = [];
  }
}
onMounted(loadEvaluatorBots);

const reviews = computed(() => reviewLine(line.value, results.value));
const blunderCount = computed(
  () => reviews.value.filter((r) => (r.loss ?? 0) >= BLUNDER_LOSS).length,
);

/** 今の局面の候補手（評価の高い順）。実際に指した手には印を付ける */
const candidates = computed(() => {
  const res = results.value.get(currentId.value);
  if (!res || !res.ok || res.terminal || !res.supported) return [];
  const next = line.value[position.value + 1]?.action;
  const playedKey = next ? actionKey(next) : null;
  return res.moves
    .filter((m) => m.visits > 0)
    .sort((a, b) => b.value - a.value || b.visits - a.visits)
    .slice(0, 5)
    .map((move) => ({
      move,
      key: actionKey(move.action),
      played: actionKey(move.action) === playedKey,
    }));
});

/** 表示中の線の、まだ解析していない局面を解析する（16 局面ずつサーバーへ） */
async function runAnalysis(): Promise<void> {
  if (!props.recordId || analyzing.value) return;
  const generation = ++analysisGeneration;
  const targets = line.value.slice(0, -1).filter((n) => !results.value.has(n.id));
  analysisNotice.value = "";
  analyzedCount.value = 0;
  analysisTotal.value = targets.length;
  analyzing.value = true;
  let evaluatorFailed = false;
  try {
    for (let i = 0; i < targets.length; i += ANALYZE_CHUNK) {
      const chunk = targets.slice(i, i + ANALYZE_CHUNK);
      const positions = chunk.map((n) => positionOf(tree.value.path(n.id)));
      const response = await fetch(`${API_BASE_URL}/replays/${props.recordId}/analyze`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${useAuthStore().token ?? ""}`,
        },
        body: JSON.stringify({ positions, evaluator: evaluator.value }),
      });
      if (generation !== analysisGeneration) return;
      if (!response.ok) {
        analysisNotice.value =
          response.status === 429
            ? t("replay.analysis.rateLimited")
            : response.status === 409 && evaluator.value !== "builtin"
              ? t("replay.analysis.evaluatorUnavailable")
              : t("replay.analysis.failed");
        // 評価器のボットが落ちた・外れたかもしれないので選択肢を取り直す
        if (response.status === 409) void loadEvaluatorBots();
        return;
      }
      const body: { results: (PositionResult | { ok: false; code?: string })[] } =
        await response.json();
      const next = new Map(results.value);
      chunk.forEach((n, k) => {
        const r = body.results[k];
        // 評価器が答えなかった局面は覚えない（もう一度押せば解析し直す）
        if (r && r.ok) next.set(n.id, r);
        else if (r && "code" in r && r.code === "EVALUATOR_FAILED") evaluatorFailed = true;
      });
      results.value = next;
      analyzedCount.value += chunk.length;
      if (evaluatorFailed) break;
    }
    if (evaluatorFailed) {
      analysisNotice.value = t("replay.analysis.evaluatorFailed");
      return;
    }
    const unsupported = targets.some((n) => {
      const r = results.value.get(n.id);
      return r && r.ok && !r.terminal && !r.supported;
    });
    if (unsupported) analysisNotice.value = t("replay.analysis.unsupported");
  } catch (err) {
    if (generation === analysisGeneration) {
      analysisNotice.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (generation === analysisGeneration) analyzing.value = false;
  }
}

/** 候補手をクリックしたら、その手で分岐する（探索モードに入る） */
function playCandidate(action: BaseGameAction): void {
  exploring.value = true;
  const playerId = action.playerId ?? seat.value ?? undefined;
  playAction(playerId ? { ...action, playerId } : action);
}

onUnmounted(() => {
  analysisGeneration++;
});

// --- 表示 ---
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
  const body = JSON.stringify(rest);
  return body === "{}" ? type : `${type} ${body}`;
}

// 記録が差し替わったら木を作り直す
watch(
  () => props.record,
  (record) => {
    pause();
    tree.value = new ReplayTree(props.ruleset, record);
    analysisGeneration++;
    analyzing.value = false;
    results.value = new Map();
    analysisNotice.value = "";
    treeVersion.value++;
    currentId.value = tree.value.rootId;
    leafId.value = descend(currentId.value);
    notice.value = "";
    emit("step", {
      step: 0,
      prevStep: -1,
      state: tree.value.node(currentId.value).state,
      action: null,
    });
  },
);

emit("step", { step: 0, prevStep: -1, state: currentNode.value.state, action: null });
</script>

<style scoped>
.branch-replay {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.view-area {
  flex: 1;
  /* 解析・分岐の木が伸びても盤面の高さを残す */
  min-height: 320px;
  display: flex;
  justify-content: center;
  align-items: center;
  overflow: auto;
  padding: 16px;
}
.controls {
  max-height: 50vh;
  overflow-y: auto;
  background: rgba(var(--v-theme-surface), 0.8);
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.slider-row,
.buttons-row,
.branch-row,
.info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
.buttons-row {
  justify-content: center;
}
.step-label {
  font-family: monospace;
  min-width: 60px;
  text-align: right;
  font-size: 0.9rem;
  color: rgba(var(--v-theme-on-surface), 0.7);
}
.scrub-slider {
  flex: 1;
  min-width: 120px;
  cursor: pointer;
  accent-color: rgb(var(--v-theme-primary));
}
.play-btn {
  width: 48px;
  height: 48px;
  border-radius: 50%;
}
.speed {
  background: transparent;
  color: inherit;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.2);
  border-radius: 4px;
  padding: 2px 6px;
}
.seat-label,
.info {
  font-size: 0.85rem;
  color: rgba(var(--v-theme-on-surface), 0.7);
}
.mono {
  font-family: monospace;
}
.notice {
  font-size: 0.85rem;
  color: rgb(var(--v-theme-warning));
}
.analysis {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.analysis-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
.candidates {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 0.8rem;
}
.candidates li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 2px 8px;
  border-radius: 4px;
  cursor: pointer;
}
.candidates li:hover {
  background: rgba(var(--v-theme-on-surface), 0.08);
}
.candidates li.played {
  outline: 1px solid rgb(var(--v-theme-primary));
}
.cand-value {
  font-weight: 600;
  min-width: 40px;
  text-align: right;
}
.cand-visits {
  color: rgba(var(--v-theme-on-surface), 0.5);
}
.tree {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 140px;
  overflow: auto;
}
.lane {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-wrap: wrap;
}
.lane-label {
  min-width: 56px;
  font-size: 0.75rem;
  color: rgba(var(--v-theme-on-surface), 0.6);
}
.node {
  min-width: 24px;
  height: 24px;
  padding: 0 4px;
  font-size: 0.7rem;
  border-radius: 12px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.25);
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.node.onLine {
  border-color: rgb(var(--v-theme-primary));
}
.node.branch {
  border-style: dashed;
}
.node.current {
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
}
</style>
