<template>
  <div class="pg">
    <header class="pg-bar">
      <strong>{{ t("playground.title") }}</strong>
      <span v-if="ext" class="pg-game-name">{{ gameName }}</span>
      <span
        class="pg-build"
        :class="`pg-build--${status?.state ?? 'building'}`"
        data-testid="build-status"
      >
        {{ buildText }}
      </span>
      <span class="pg-spacer" />
      <label class="pg-inline">
        {{ t("playground.locale") }}
        <select v-model="locale" data-testid="locale">
          <option value="ja">日本語</option>
          <option value="en">English</option>
        </select>
      </label>
    </header>

    <pre v-if="status?.state === 'error'" class="pg-error" data-testid="build-error">{{
      status.error
    }}</pre>

    <div v-if="!ext" class="pg-empty">{{ loadError ?? t("playground.no_bundle") }}</div>

    <main v-else class="pg-main">
      <!-- 対局の設定 -->
      <aside class="pg-panel pg-setup">
        <label v-if="extensions.length > 1" class="pg-field">
          {{ t("playground.game") }}
          <select v-model="draft.type" @change="resetDraft(draft.type)">
            <option v-for="e in extensions" :key="e.type" :value="e.type">{{ e.type }}</option>
          </select>
        </label>

        <div class="pg-field">
          <div class="pg-row">
            <span>{{ t("playground.seats") }}</span>
            <span class="pg-spacer" />
            <button
              type="button"
              :disabled="draft.seats.length <= ext.minPlayers"
              @click="removeSeat"
            >
              −
            </button>
            <button type="button" :disabled="draft.seats.length >= ext.maxPlayers" @click="addSeat">
              ＋
            </button>
          </div>
          <label v-for="(seat, i) in draft.seats" :key="i" class="pg-row">
            <span class="pg-seat-id">{{ seat.id }}</span>
            <select v-model="seat.kind" :data-testid="`seat-kind-${i}`">
              <option value="human">{{ t("playground.kind_human") }}</option>
              <option value="random">{{ t("playground.kind_random") }}</option>
              <option value="mcts">{{ t("playground.kind_mcts") }}</option>
            </select>
          </label>
        </div>

        <label class="pg-field">
          {{ t("playground.seed") }}
          <input v-model="draft.seed" type="text" data-testid="seed" />
        </label>

        <div v-if="optionFields.length > 0" class="pg-field">
          <span>{{ t("playground.options") }}</span>
          <label v-for="{ key, field } in optionFields" :key="key" class="pg-row">
            <span>{{ optionLabel(key) }}</span>
            <input
              v-if="field.kind === 'boolean'"
              v-model="draftOptions[key]"
              type="checkbox"
              :data-testid="`option-${key}`"
            />
            <select
              v-else-if="field.kind === 'choice'"
              v-model="draftOptions[key]"
              :data-testid="`option-${key}`"
            >
              <option v-for="c in field.choices" :key="String(c)" :value="c">{{ c }}</option>
            </select>
            <input
              v-else-if="field.kind === 'integer' || field.kind === 'number'"
              v-model.number="draftOptions[key]"
              type="number"
              :min="field.min"
              :max="field.max"
              :step="field.step ?? (field.kind === 'integer' ? 1 : 'any')"
              :data-testid="`option-${key}`"
            />
            <input v-else v-model="draftOptions[key]" type="text" :data-testid="`option-${key}`" />
          </label>
        </div>

        <label class="pg-field">
          {{ t("playground.turn_limit") }}
          <select v-model.number="draft.turnLimitMs" data-testid="turn-limit">
            <option :value="0">{{ t("playground.turn_limit_none") }}</option>
            <option :value="30_000">30 s</option>
            <option :value="86_400_000">1 day</option>
          </select>
        </label>

        <button type="button" class="pg-primary" data-testid="new-game" @click="startNew">
          {{ t("playground.new_game") }}
        </button>
        <button type="button" :disabled="!setup" @click="restart">
          {{ t("playground.restart") }}
        </button>
        <button type="button" :disabled="steps.length === 0" data-testid="undo" @click="undo">
          {{ t("playground.undo") }}
        </button>
        <button
          v-if="deadlineSeconds !== null"
          type="button"
          data-testid="timeout"
          @click="timeOut"
        >
          {{ t("playground.timeout") }}
        </button>
        <p v-if="deadlineSeconds !== null" class="pg-note">
          {{ t("playground.deadline", { s: deadlineSeconds }) }}
        </p>

        <section class="pg-checks">
          <h3>{{ t("playground.checks") }}</h3>
          <p v-if="!status?.checks">{{ t("playground.checks_running") }}</p>
          <template v-else>
            <p v-if="status.checks.every((r) => r.ok)" class="pg-ok">
              ✓ {{ t("playground.checks_ok") }}
            </p>
            <ul>
              <template v-for="report in status.checks" :key="report.type">
                <li
                  v-for="check in report.checks.filter((c) => !c.ok)"
                  :key="check.name"
                  class="pg-ng"
                >
                  ✗ {{ report.type }} / {{ check.name }}: {{ check.detail }}
                </li>
              </template>
            </ul>
          </template>
        </section>

        <!-- どの項目が誰に見えるか（適合性テストが対局を進めて調べたもの） -->
        <section v-if="visibility" class="pg-checks" data-testid="visibility">
          <h3>{{ t("playground.visibility") }}</h3>
          <p class="pg-note">{{ t("playground.visibility_public") }}</p>
          <ul>
            <li v-for="path in visibility.public" :key="path">
              <code>{{ path }}</code>
              <span v-if="visibility.suspicious.includes(path)" class="pg-warn">
                ⚠ {{ t("playground.visibility_suspicious") }}
              </span>
            </li>
          </ul>
          <template v-if="visibility.secret.length > 0">
            <p class="pg-note">{{ t("playground.visibility_secret") }}</p>
            <ul>
              <li v-for="s in visibility.secret" :key="s.path">
                🔒 <code>{{ s.path }}</code> （{{
                  s.audience.map((a) => t(`playground.audience_${a}`)).join(" / ")
                }}）
              </li>
            </ul>
          </template>
        </section>
      </aside>

      <!-- 盤面 -->
      <section class="pg-board">
        <nav class="pg-row pg-center-tabs">
          <button
            type="button"
            class="pg-tab"
            :class="{ 'pg-tab--on': centerTab === 'play' }"
            data-testid="tab-play"
            @click="centerTab = 'play'"
          >
            {{ t("playground.tab_play") }}
          </button>
          <button
            type="button"
            class="pg-tab"
            :class="{ 'pg-tab--on': centerTab === 'help' }"
            data-testid="tab-help"
            @click="centerTab = 'help'"
          >
            {{ t("playground.tab_help") }}
          </button>
          <button
            type="button"
            class="pg-tab"
            :class="{ 'pg-tab--on': centerTab === 'analysis' }"
            data-testid="tab-analysis"
            @click="centerTab = 'analysis'"
          >
            {{ t("playground.tab_analysis") }}
          </button>
        </nav>
        <!-- 解析は重いので、タブを切り替えても結果と実行中の解析を残す（v-show） -->
        <AnalysisPanel
          v-if="ext"
          v-show="centerTab === 'analysis'"
          :ext="ext"
          :players="draft.seats.length"
          :options="analysisOptions"
          :build="status?.state === 'ok' ? status.build : null"
        />
        <HelpPreview
          v-if="centerTab === 'help' && ext"
          :key="`${ext.type}-${locale}`"
          :ext="ext"
          :locale="locale"
          :state="viewState"
        />
        <template v-else-if="match && centerTab === 'play'">
          <div class="pg-row pg-views">
            <span>{{ t("playground.viewing_as") }}</span>
            <button
              v-for="id in viewers"
              :key="id"
              type="button"
              class="pg-tab"
              :class="{ 'pg-tab--on': viewer === id, 'pg-tab--turn': activePlayers.includes(id) }"
              :data-testid="`view-${id}`"
              @click="viewer = id"
            >
              {{ id === SPECTATOR ? t("playground.spectator") : id }}
            </button>
            <label class="pg-inline">
              <input v-model="follow" type="checkbox" data-testid="follow" />
              {{ t("playground.follow_turn") }}
            </label>
          </div>
          <div class="pg-row">
            <p class="pg-status" data-testid="match-status">{{ statusText }}</p>
            <span class="pg-spacer" />
            <label class="pg-inline">
              <input v-model="soundOn" type="checkbox" data-testid="sound-on" />
              {{ t("playground.sound_on") }}
            </label>
            <button
              type="button"
              :disabled="!canHint || hintLoading"
              data-testid="hint"
              @click="requestHint"
            >
              💡 {{ hintLoading ? t("playground.hint_thinking") : t("playground.hint") }}
            </button>
          </div>
          <p v-if="hintNote" class="pg-note">{{ hintNote }}</p>
          <BoardMount
            :ext="ext"
            :state="viewState!"
            :my-player-id="viewer === SPECTATOR ? undefined : viewer"
            :hint="shownHint"
            @action="onBoardAction"
          />
        </template>
      </section>

      <!-- ログと状態 -->
      <aside class="pg-panel pg-side">
        <h3>{{ t("playground.log") }}</h3>
        <p class="pg-note">{{ t("playground.log_unmasked") }}</p>
        <ol class="pg-log" data-testid="log">
          <li v-if="log.length === 0" class="pg-note">{{ t("playground.log_empty") }}</li>
          <li v-for="(entry, i) in log" :key="i" :class="`pg-log--${entry.kind}`">
            {{ entry.text }}
          </li>
        </ol>
        <h3>{{ t("playground.sound") }}</h3>
        <p v-if="soundError" class="pg-ng">{{ soundError }}</p>
        <p v-else-if="!hasSoundProfile" class="pg-note">{{ t("playground.sound_none") }}</p>
        <template v-else>
          <p class="pg-note">{{ t("playground.sound_bgm", { key: bgmKey ?? "—" }) }}</p>
          <ol class="pg-log" data-testid="sound-log">
            <li v-if="soundLog.length === 0" class="pg-note">{{ t("playground.sound_empty") }}</li>
            <li
              v-for="(entry, i) in soundLog"
              :key="i"
              :class="{ 'pg-log--reject': !entry.defined }"
            >
              🔊 {{ entry.key }}
              <small>({{ entry.from }}{{ entry.delayMs ? `, +${entry.delayMs} ms` : "" }})</small>
              <span v-if="!entry.defined"> — {{ t("playground.sound_undefined") }}</span>
            </li>
          </ol>
          <p class="pg-note">{{ t("playground.sound_common") }}</p>
        </template>
        <h3>{{ t("playground.state") }}</h3>
        <!-- ラベルは固定（チェックを入れると何をするか）。今どちらを出しているかは下に書く -->
        <label class="pg-inline">
          <input v-model="showFull" type="checkbox" data-testid="show-full-state" />
          {{ t("playground.show_full_state") }}
        </label>
        <p class="pg-note">
          {{ showFull ? t("playground.state_full") : t("playground.state_view") }}
        </p>
        <pre class="pg-json" data-testid="state-json">{{ stateJson }}</pre>
      </aside>
    </main>
  </div>
</template>

<script setup lang="ts">
// uge-ext dev のプレイグラウンド。ビルドされた拡張機能を読み込み、ブラウザの中のエンジンで対局する。
// 全員の席を 1 画面で切り替えて遊べ（ホットシート）、席を AI にもできる。手はテストの道具（TestMatch）で
// サーバーと同じ経路を通すので、着席していない・形が違う・手番でない手は本番と同じ理由で拒否される。
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
  applyCreateOptionsSchema,
  effectiveDeadline,
  visibleCreateOptions,
  type BaseGameAction,
  type BaseGameState,
} from "@engine/sdk";
import type { AnyGameExtension } from "@engine/sdk/ui";
import { SPECTATOR } from "@engine/extension-builder/testing";
import BoardMount from "@engine/extension-builder/playground/BoardMount.vue";
import { playgroundMessages } from "@engine/extension-builder/playground/messages";
import HelpPreview from "@engine/extension-builder/playground/help/HelpPreview.vue";
import AnalysisPanel from "@engine/extension-builder/playground/analysis/AnalysisPanel.vue";
import { PlaygroundSound, type PlayedCue } from "@engine/extension-builder/playground/sound";
import {
  loadBundle,
  messagesOf,
  subscribeBuildStatus,
  type DevBuildStatus,
} from "@engine/extension-builder/playground/runtime";
import {
  createSeatAi,
  loadSession,
  rejectionKey,
  replaySession,
  saveSession,
  toClientAction,
  type MatchSetup,
  type PlaygroundMatch,
  type Step,
} from "@engine/extension-builder/playground/session";

const { t, te, locale, setLocaleMessage } = useI18n();

const status = ref<DevBuildStatus | null>(null);
const extensions = shallowRef<AnyGameExtension[]>([]);
const loadError = ref<string | null>(null);
let loadedBuild = 0;

const setup = ref<MatchSetup | null>(null);
const steps = ref<Step[]>([]);
const match = shallowRef<PlaygroundMatch | null>(null);
// match は中身が変わっても参照が同じなので、変わったことをこの番号で知らせる
const tick = ref(0);
const viewer = ref<string>(SPECTATOR);
const follow = ref(true);
const showFull = ref(false);
const log = ref<{ kind: "move" | "reject" | "info"; text: string }[]>([]);
const centerTab = ref<"play" | "help" | "analysis">("play");

// 効果音（ui.sound）。手が進むたびに、表示している視点で onAction / onStateChange を評価して鳴らす
const sound = new PlaygroundSound();
const soundOn = ref(true);
const hasSoundProfile = ref(false);
const soundError = ref<string | null>(null);
const soundLog = ref<PlayedCue[]>([]);
const bgmKey = ref<string | null>(null);

// ヒント（ホストと同じく MCTS。見えない情報があればその視点でマスクした局面を読む）
const hint = ref<{ tick: number; viewer: string; action: BaseGameAction } | null>(null);
const hintLoading = ref(false);

// 設定の下書き（「新しい対局」で setup になる）
const draft = reactive<MatchSetup>({
  type: "",
  seats: [],
  seed: "dev",
  options: {},
  turnLimitMs: 0,
});
const draftOptions = reactive<Record<string, unknown>>({});

const ext = computed(() =>
  extensions.value.find((e) => e.type === (setup.value?.type ?? draft.type)),
);
const gameName = computed(() => (ext.value ? t(`games.${ext.value.type}.name`) : ""));
const optionFields = computed(() => visibleCreateOptions(ext.value?.createOptions));
const optionLabel = (key: string) => {
  const k = `games.${ext.value?.type}.options.${key}.label`;
  return te(k) ? t(k) : key;
};

const buildText = computed(() => {
  const s = status.value;
  if (!s || s.state === "building") return t("playground.building");
  if (s.state === "error") return t("playground.build_failed");
  return t("playground.built", { build: s.build, ms: s.ms ?? 0 });
});

// --- 対局 ---

const state = computed<BaseGameState | null>(() => {
  void tick.value;
  return match.value?.state ?? null;
});
const activePlayers = computed(() => state.value?.activePlayers ?? []);
const viewers = computed(() => [...(setup.value?.seats.map((s) => s.id) ?? []), SPECTATOR]);
// 盤面に渡す状態は、サーバーから届くのと同じく JSON を通した形にする（JSON にできない値に頼る盤面を見つける）
const viewState = computed<BaseGameState | null>(() => {
  void tick.value;
  const m = match.value;
  return m ? (JSON.parse(JSON.stringify(m.view(viewer.value))) as BaseGameState) : null;
});
const stateJson = computed(() => {
  void tick.value;
  const m = match.value;
  if (!m) return "";
  return JSON.stringify(showFull.value ? m.state : m.view(viewer.value), null, 2);
});
const statusText = computed(() => {
  const s = state.value;
  if (!s) return "";
  if (s.status === "WAITING") return t("playground.status_waiting");
  if (s.status === "FINISHED") {
    return t("playground.status_finished", {
      message: s.message ?? match.value?.result.message ?? "",
    });
  }
  return t("playground.status_playing", { players: activePlayers.value.join(", ") || "—" });
});
const deadlineSeconds = computed(() => {
  void tick.value;
  const m = match.value;
  const deadline = m && m.state.status === "PLAYING" ? effectiveDeadline(m.state) : undefined;
  return deadline === undefined || !m ? null : Math.max(0, Math.ceil((deadline - m.now) / 1000));
});

// 今のゲームの「見える範囲」（適合性テストの報告から）
const visibility = computed(
  () => status.value?.checks?.find((r) => r.type === ext.value?.type)?.visibility ?? null,
);

const shownHint = computed(() =>
  hint.value && hint.value.tick === tick.value && hint.value.viewer === viewer.value
    ? hint.value.action
    : undefined,
);
const canHint = computed(() => {
  void tick.value;
  const m = match.value;
  return (
    !!m && viewer.value !== SPECTATOR && !m.finished && m.legalActions(viewer.value).length > 0
  );
});
const hintNote = computed(() =>
  ext.value && ext.value.ui?.help?.hints !== true ? t("playground.hint_not_enabled") : "",
);

async function requestHint() {
  const m = match.value;
  const e = ext.value;
  if (!m || !e || !canHint.value) return;
  const playerId = viewer.value;
  const at = tick.value;
  hintLoading.value = true;
  try {
    const { view, hiddenInformation } = m.aiView(playerId);
    const action = await createSeatAi(e, "mcts", playerId, hiddenInformation).computeNextMove(
      view,
      m.legalActions(playerId),
      { hiddenInformation },
    );
    if (action && tick.value === at) {
      hint.value = { tick: at, viewer: playerId, action };
      log.value.push({
        kind: "info",
        text: `💡 ${playerId}: ${JSON.stringify(toClientAction(action))}`,
      });
    }
  } finally {
    hintLoading.value = false;
  }
}

/** 手が進んだ後の効果音（prev は手の前に、表示している視点で取ったマスク済みの状態） */
function playSounds(prev: BaseGameState) {
  const m = match.value;
  if (!m || !hasSoundProfile.value) return;
  const ctx = { myPlayerId: viewer.value, mode: "live" as const };
  const next = m.view(viewer.value);
  const last = m.history.at(-1);
  const action = last ? m.actionSeenBy(last, viewer.value) : null;
  const played = sound.onMove(action, prev, next, ctx);
  soundLog.value = [...played, ...soundLog.value].slice(0, 30);
  bgmKey.value = sound.syncBgm(next, ctx);
}

async function loadSound(e: AnyGameExtension) {
  await sound.load(e);
  hasSoundProfile.value = !!sound.profile;
  soundError.value = sound.error;
  soundLog.value = [];
  const m = match.value;
  if (m && sound.profile) {
    bgmKey.value = sound.syncBgm(m.view(viewer.value), { myPlayerId: viewer.value, mode: "live" });
  }
}

const kindOf = (playerId: string) =>
  setup.value?.seats.find((s) => s.id === playerId)?.kind ?? "human";

function persist() {
  if (setup.value) saveSession({ setup: setup.value, steps: steps.value });
}

/** 局面が変わった後: 再描画・保存・視点の追従・AI の手番 */
function changed() {
  tick.value++;
  persist();
  const humans = activePlayers.value.filter((p) => kindOf(p) === "human");
  if (follow.value && humans.length > 0 && !humans.includes(viewer.value))
    viewer.value = humans[0]!;
  scheduleAi();
}

const thinking = new Set<string>();
function scheduleAi() {
  const m = match.value;
  const e = ext.value;
  if (!m || !e || m.finished) return;
  for (const playerId of activePlayers.value) {
    const kind = kindOf(playerId);
    if (kind === "human" || thinking.has(playerId)) continue;
    const legal = m.legalActions(playerId);
    if (legal.length === 0) continue;
    thinking.add(playerId);
    const { view, hiddenInformation } = m.aiView(playerId);
    // 盤面の描画を先に済ませてから考える
    setTimeout(() => {
      createSeatAi(e, kind, playerId, hiddenInformation)
        .computeNextMove(view, legal, { hiddenInformation })
        .then((action) => {
          thinking.delete(playerId);
          if (match.value !== m || !action) return;
          act(playerId, toClientAction(action));
        })
        .catch((err: unknown) => {
          thinking.delete(playerId);
          log.value.push({ kind: "reject", text: `AI ${playerId}: ${String(err)}` });
        });
    }, 50);
  }
}

function act(playerId: string, action: Record<string, unknown>) {
  const m = match.value;
  if (!m || !ext.value) return;
  const before = m.view(viewer.value);
  const result = m.tryAct(playerId, action);
  if (result.ok) {
    steps.value.push({ kind: "act", playerId, action, now: m.now });
    log.value.push({ kind: "move", text: `${playerId}: ${JSON.stringify(action)}` });
    playSounds(before);
    changed();
    return;
  }
  const key = rejectionKey(ext.value.type, result.rejection);
  const reason =
    key && te(key)
      ? `${t(key, result.rejection.params ?? {})} (${result.rejection.code})`
      : `${result.rejection.scope}/${result.rejection.code}${result.rejection.message ? ` — ${result.rejection.message}` : ""}`;
  log.value.push({ kind: "reject", text: t("playground.rejected", { player: playerId, reason }) });
}

function onBoardAction(action: BaseGameAction) {
  if (viewer.value === SPECTATOR) return;
  act(viewer.value, toClientAction(action));
}

/** 対局を作り、記録した手を指し直す。rebuilt はビルドし直した後の復元（そのビルド番号と指し直した手数をログに出す） */
function begin(next: MatchSetup, recorded: Step[] = [], rebuilt?: number) {
  const e = extensions.value.find((x) => x.type === next.type);
  if (!e) return;
  thinking.clear();
  setup.value = next;
  const replay = replaySession(e, { setup: next, steps: recorded });
  match.value = replay.match;
  steps.value = replay.steps;
  log.value = replay.steps.map((s) => ({
    kind: "move" as const,
    text: s.kind === "act" ? `${s.playerId}: ${JSON.stringify(s.action)}` : "TIMEOUT",
  }));
  if (rebuilt !== undefined) {
    log.value.push({
      kind: "info",
      text: t("playground.replayed", { build: rebuilt, n: replay.steps.length }),
    });
  }
  if (replay.failed) {
    log.value.push({
      kind: "reject",
      text: t("playground.replay_failed", {
        n: replay.failed.index + 1,
        reason: replay.failed.reason,
      }),
    });
  }
  if (!viewers.value.includes(viewer.value)) viewer.value = next.seats[0]?.id ?? SPECTATOR;
  changed();
}

function currentOptions(): Record<string, unknown> {
  const e = ext.value;
  if (!e) return {};
  // ホストの部屋作成と同じく、許可リストとキーをまたぐ制約を通す
  return applyCreateOptionsSchema(e.createOptions ?? {}, { ...draftOptions }, e.refineCreateOptions)
    .options;
}

// 解析に使うルールの設定（左の「ルールの設定」の今の値。対局を始め直さなくても反映する）
const analysisOptions = computed(() => {
  void Object.values(draftOptions);
  return currentOptions();
});

function startNew() {
  begin({
    type: draft.type,
    seats: draft.seats.map((s) => ({ ...s })),
    seed: draft.seed || "dev",
    options: currentOptions(),
    turnLimitMs: draft.turnLimitMs,
  });
}

function restart() {
  if (setup.value) begin(setup.value);
}

/** 最後の人間の手（とその後の AI の手）を取り消す */
function undo() {
  if (!setup.value) return;
  const list = [...steps.value];
  while (list.length > 0) {
    const last = list.pop()!;
    if (last.kind === "act" && kindOf(last.playerId) === "human") break;
  }
  begin(setup.value, list);
}

function timeOut() {
  const m = match.value;
  if (!m) return;
  const before = m.view(viewer.value);
  const players = m.timeout();
  playSounds(before);
  steps.value.push({ kind: "timeout", now: m.now });
  log.value.push({ kind: "info", text: `TIMEOUT: ${players.join(", ")}` });
  changed();
}

function resetDraft(type: string) {
  const e = extensions.value.find((x) => x.type === type);
  if (!e) return;
  draft.type = type;
  draft.seats = Array.from({ length: e.minPlayers }, (_, i) => ({
    id: `p${i + 1}`,
    kind: "human" as const,
  }));
  for (const key of Object.keys(draftOptions)) delete draftOptions[key];
  for (const { key, field } of visibleCreateOptions(e.createOptions)) {
    if (field.default !== undefined) draftOptions[key] = field.default;
  }
}

function addSeat() {
  draft.seats.push({ id: `p${draft.seats.length + 1}`, kind: "human" });
}
function removeSeat() {
  draft.seats.pop();
}

// --- ビルドの読み込み ---

/**
 * 文言を差し替える（ホストと同じく games.<type> の下に取り込む）。拡張機能の文言から消したキーが残らないよう、
 * 足すのではなく置き換える
 */
function setMessages(list: AnyGameExtension[]) {
  for (const lang of ["ja", "en"] as const) {
    const games = Object.fromEntries(list.map((e) => [e.type, messagesOf(e, lang)]));
    setLocaleMessage(lang, { ...playgroundMessages[lang], games });
  }
}

// 読み込みは 1 つずつ。読み込み中に次のビルドが来たら、終わってから最新のものだけを読む
let loadingBundle = false;
let pendingStatus: DevBuildStatus | null = null;
// ページを読み込み直さずに差し替えた回数。古いモジュールはメモリに残るので、多くなったら読み込み直す
let softReloads = 0;
const SOFT_RELOAD_LIMIT = 50;

async function onStatus(next: DevBuildStatus) {
  status.value = next;
  if (next.state !== "ok" || next.build <= loadedBuild) return;
  if (loadingBundle) {
    pendingStatus = next;
    return;
  }
  loadingBundle = true;
  try {
    if (loadedBuild === 0) await firstLoad(next.build);
    else await reloadBundle(next.build);
  } finally {
    loadingBundle = false;
  }
  const pending = pendingStatus;
  pendingStatus = null;
  if (pending) await onStatus(pending);
}

/**
 * ビルドし直したとき: ページはそのままで、新しいバンドルを本番と同じ経路で読み込み直し、盤面を載せ直して
 * 記録した手を新しいルールで指し直す（タブ・視点・ヘルプの章・スクロール位置は残る。盤面の中の一時的な状態は消える）
 */
async function reloadBundle(build: number) {
  if (++softReloads > SOFT_RELOAD_LIMIT) {
    persist();
    location.reload();
    return;
  }
  let list: AnyGameExtension[];
  try {
    list = await loadBundle(build);
  } catch (err) {
    // 新しいバンドルを読めなければ、前のビルドのまま動かし続ける
    loadedBuild = build;
    loadError.value = `${err instanceof Error ? err.message : String(err)} (${t("playground.kept_previous")})`;
    return;
  }
  loadedBuild = build;
  loadError.value = null;
  setMessages(list);
  extensions.value = list;
  const current = setup.value && list.find((e) => e.type === setup.value!.type);
  if (current && setup.value) {
    begin(setup.value, steps.value, build);
  } else if (list[0]) {
    resetDraft(list[0].type);
    startNew();
  }
  const e = ext.value;
  if (e) void loadSound(e);
}

async function firstLoad(build: number) {
  loadedBuild = build;
  try {
    const list = await loadBundle(build);
    setMessages(list);
    extensions.value = list;
    void loadSound(list[0]!);
    const saved = loadSession();
    const first = list.find((e) => e.type === saved?.setup.type) ?? list[0]!;
    resetDraft(first.type);
    if (saved && saved.setup.type === first.type) {
      Object.assign(draft, { ...saved.setup, seats: saved.setup.seats.map((s) => ({ ...s })) });
      Object.assign(draftOptions, saved.setup.options);
      begin(saved.setup, saved.steps, build);
    } else {
      startNew();
    }
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err);
  }
}

let unsubscribe: () => void = () => {};
onMounted(() => {
  unsubscribe = subscribeBuildStatus((s) => void onStatus(s));
});
onBeforeUnmount(() => unsubscribe());

watch(follow, (on) => on && changed());
watch(soundOn, (on) => {
  sound.enabled = on;
  if (!on) sound.stopBgm();
  const m = match.value;
  if (on && m)
    bgmKey.value = sound.syncBgm(m.view(viewer.value), { myPlayerId: viewer.value, mode: "live" });
});
watch(
  () => draft.type,
  (type) => {
    const e = extensions.value.find((x) => x.type === type);
    if (e) void loadSound(e);
  },
);
watch(locale, (l) => {
  try {
    localStorage.setItem("uge-playground-locale", l);
  } catch {
    // 保存できなくても切り替えはできる
  }
});
</script>

<style>
:root {
  color-scheme: light dark;
  font-family:
    system-ui,
    -apple-system,
    "Segoe UI",
    sans-serif;
}
body {
  margin: 0;
}
/* Vuetify の CSS リセット（盤面のために読み込んでいる）で消える、設定の欄の見た目を戻す */
.pg select,
.pg input[type="text"],
.pg input[type="number"] {
  border: 1px solid rgba(127, 127, 127, 0.5);
  border-radius: 6px;
  padding: 0.2rem 0.4rem;
  background: rgba(127, 127, 127, 0.06);
  color: inherit;
  font: inherit;
}
.pg select {
  appearance: auto;
}
.pg input[type="checkbox"] {
  appearance: auto;
}
.pg-panel button {
  border: 1px solid rgba(127, 127, 127, 0.5);
  border-radius: 6px;
  padding: 0.3rem 0.6rem;
  background: rgba(127, 127, 127, 0.08);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.pg-panel button:disabled {
  opacity: 0.45;
  cursor: default;
}
.pg-panel button.pg-primary {
  background: #2563eb;
  border-color: #2563eb;
  color: #fff;
}
/* 画面全体で使う共通のクラス（子の部品からも使う） */
.pg-spacer {
  flex: 1;
}
.pg-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.pg-inline {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}
.pg-note {
  margin: 0;
  font-size: 0.8rem;
  opacity: 0.7;
}
.pg-warn {
  color: #d97706;
  font-size: 0.8rem;
}
.pg-tab {
  border: 1px solid rgba(127, 127, 127, 0.4);
  border-radius: 999px;
  padding: 0.15rem 0.7rem;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.pg-tab--on {
  background: #2563eb;
  border-color: #2563eb;
  color: #fff;
}
.pg-tab--turn::after {
  content: " ●";
  color: #f59e0b;
}
/* 子の部品（ヘルプのプレビュー）のボタン。盤面のボタンには当てない */
.pg-btn {
  border: 1px solid rgba(127, 127, 127, 0.5);
  border-radius: 6px;
  padding: 0.3rem 0.6rem;
  background: rgba(127, 127, 127, 0.08);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.pg-btn.pg-primary {
  background: #2563eb;
  border-color: #2563eb;
  color: #fff;
}
</style>

<style scoped>
.pg {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}
.pg-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
  padding: 0.5rem 1rem;
  border-bottom: 1px solid rgba(127, 127, 127, 0.3);
}
.pg-game-name {
  font-weight: 600;
}
.pg-build {
  font-size: 0.85rem;
  padding: 0.1rem 0.6rem;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.15);
}
.pg-build--ok {
  background: #dcfce7;
  color: #166534;
}
.pg-build--error {
  background: #fee2e2;
  color: #991b1b;
}
.pg-error {
  margin: 0;
  padding: 1rem;
  background: #fee2e2;
  color: #7f1d1d;
  white-space: pre-wrap;
  max-height: 40vh;
  overflow: auto;
}
.pg-empty {
  padding: 2rem;
  opacity: 0.7;
}
.pg-main {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr) 320px;
  flex: 1;
  min-height: 0;
}
@media (max-width: 1100px) {
  .pg-main {
    grid-template-columns: 1fr;
  }
}
.pg-panel {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: 0.75rem;
  border-right: 1px solid rgba(127, 127, 127, 0.2);
  font-size: 0.9rem;
  overflow: auto;
}
.pg-side {
  border-right: 0;
  border-left: 1px solid rgba(127, 127, 127, 0.2);
}
.pg-field {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}
.pg-seat-id {
  min-width: 2.5rem;
  font-family: ui-monospace, monospace;
}
.pg-primary {
  font-weight: 600;
}
.pg-checks h3,
.pg-side h3 {
  margin: 0.5rem 0 0;
  font-size: 0.9rem;
}
.pg-checks ul {
  margin: 0;
  padding-left: 1rem;
}
.pg-ok {
  color: #16a34a;
  margin: 0;
}
.pg-ng {
  color: #dc2626;
}
.pg-board {
  min-width: 0;
  padding: 0.75rem;
  overflow: auto;
}
.pg-views {
  margin-bottom: 0.25rem;
}
.pg-center-tabs {
  margin-bottom: 0.5rem;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid rgba(127, 127, 127, 0.2);
}
.pg-board > .pg-row > button {
  border: 1px solid rgba(127, 127, 127, 0.5);
  border-radius: 6px;
  padding: 0.2rem 0.6rem;
  background: rgba(127, 127, 127, 0.08);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.pg-board > .pg-row > button:disabled {
  opacity: 0.45;
  cursor: default;
}
.pg-status {
  margin: 0.25rem 0;
  font-weight: 600;
}
.pg-log {
  margin: 0;
  padding-left: 1.5rem;
  max-height: 30vh;
  overflow: auto;
  font-family: ui-monospace, monospace;
  font-size: 0.8rem;
}
.pg-log--reject {
  color: #dc2626;
}
.pg-log--info {
  color: #2563eb;
}
.pg-json {
  margin: 0;
  padding: 0.5rem;
  border-radius: 6px;
  background: rgba(127, 127, 127, 0.1);
  font-size: 0.75rem;
  overflow: auto;
  max-height: 45vh;
}
</style>
