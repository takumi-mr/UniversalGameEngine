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

      <!-- AI による解析: 評価器（複数可）ごとの手の評価・疑問手・候補手の比較 -->
      <AnalysisPanel
        :record-id="recordId"
        :game-type="gameType"
        :line="line"
        :current-id="currentId"
        :position-of-node="positionOfNode"
        :reset-key="record"
        @select="select"
        @play="playCandidate"
      />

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
import { computed, onUnmounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { BaseGameAction, BaseGameState, GameRecord, GameRuleset } from "@engine/sdk";
import { gameRegistry } from "@engine/extension-host";
import {
  ReplayTree,
  type ReplayBranchesJson,
  type ReplayNode,
} from "@engine/shared/replay/ReplayTree";
import type { ReplayStepEvent } from "@/components/replayEvents";
import AnalysisPanel from "@/components/replay/AnalysisPanel.vue";
import { positionOf } from "@/components/replay/analysis";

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

// --- 解析（AnalysisPanel） ---
/** 局面のノードを、解析 API に渡す形（本線の何手目 + 分岐の手）にする */
const positionOfNode = (nodeId: string) => positionOf(tree.value.path(nodeId));

/** 候補手をクリックしたら、その手で分岐する（探索モードに入る） */
function playCandidate(action: BaseGameAction): void {
  exploring.value = true;
  const playerId = action.playerId ?? seat.value ?? undefined;
  playAction(playerId ? { ...action, playerId } : action);
}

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
