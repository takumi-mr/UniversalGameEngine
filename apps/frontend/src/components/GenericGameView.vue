<template>
  <div class="generic-view">
    <!-- Main Game Area -->
    <div class="panel">
      <div class="panel-header">
        <div class="game-title">{{ gameEmoji }} {{ $t(`games.${gameType}.name`) }}</div>
        <div class="room-id">
          🔑 Room: <span>{{ roomId }}</span>
        </div>
        <!-- プライベートの部屋: 招待する人に伝える PIN -->
        <div v-if="roomPin" class="room-pin" data-testid="room-pin">
          🔒 {{ $t("rooms.private.pin_chip") }}: <span class="pin-value">{{ roomPin }}</span>
        </div>
        <div class="status-pill" :class="statusClass">
          {{ connectionStatus }}
        </div>
      </div>

      <div v-if="errorMsg" class="error-banner">⚠️ {{ errorMsg }}</div>

      <!-- 終局後: リプレイを見る・ファイルに保存する（部屋が自動で片付けられるまで。記録はサーバーにある） -->
      <div v-if="gameState?.status === 'FINISHED'" class="finished-bar" data-testid="finished-bar">
        <span class="finished-label">🏁 {{ $t("replay.file.finished_hint") }}</span>
        <v-btn
          size="small"
          color="primary"
          variant="tonal"
          prepend-icon="mdi-movie-open-play"
          data-testid="replay-open"
          @click="openReplay"
        >
          {{ $t("replay.file.open") }}
        </v-btn>
        <v-btn
          size="small"
          variant="tonal"
          prepend-icon="mdi-content-save"
          :loading="savingReplay"
          data-testid="replay-save"
          @click="saveReplay"
        >
          {{ $t("replay.file.save") }}
        </v-btn>
      </div>

      <!-- Specialized Game Component -->
      <div v-if="gameState" class="game-container">
        <!-- Waiting Overlay -->
        <div v-if="gameState.status === 'WAITING'" class="waiting-overlay">
          <div class="waiting-content">
            <div class="loader-ring" />
            <h3>{{ $t("common.waiting_for_players") }}</h3>
            <p v-if="gameMinPlayers">
              {{ $t("common.min_players_required", { min: gameMinPlayers }) }}
              <br />
              <span class="player-count">{{ currentPlayerCount }} / {{ gameMinPlayers }}</span>
            </p>
            <div class="waiting-subtext">
              Game will start automatically when enough players join.
            </div>
          </div>
        </div>

        <GameBoardHost
          v-if="hasBoard && gameState && gameState.status !== 'WAITING'"
          :game-type="gameType"
          :rules-version="roomRulesVersion"
          :state="gameState"
          :game-id="roomId"
          :my-player-id="myPlayerId"
          :clock-skew="clockSkew"
          :hint="boardHint"
          @action="onGameAction"
        />

        <!-- Fallback if no specialized component -->
        <div v-else-if="!hasBoard && gameState.status !== 'WAITING'" class="state-block">
          <div class="state-header">
            <span class="tag">Raw Game State</span>
            <span class="status-badge" :class="gameState.status">{{ gameState.status }}</span>
          </div>
          <div v-if="gameState.activePlayers" class="current-player">
            🎯 Active: {{ gameState.activePlayers.join(", ") || "—" }}
          </div>
          <div v-if="gameState.message" class="game-message">
            {{ gameState.message }}
          </div>
          <pre class="json-view">{{ prettyState }}</pre>
        </div>

        <!-- 手番の締切カウントダウン -->
        <!-- 非同期対局（1 手 N 日）では日・時間で出す -->
        <div
          v-if="remaining !== null && gameState.status === 'PLAYING'"
          class="deadline-badge"
          :class="{ urgent: remaining.totalMs <= 5000 }"
          data-testid="deadline-badge"
        >
          {{ isAsync ? "📅" : "⏱" }} {{ formatRemaining(remaining, t) }}
        </div>

        <!-- Your Turn Notification -->
        <!-- type="transition": 狭い画面で数秒後に消す animation の長さを出入りの待ち時間に使わない -->
        <Transition name="slide-fade" type="transition">
          <div v-if="isMyTurn && gameState.status === 'PLAYING'" class="turn-notification">
            <div class="turn-content">
              <v-icon icon="mdi-star" class="turn-icon" />
              <span>{{ $t("common.your_turn") }}</span>
            </div>
          </div>
        </Transition>
      </div>

      <div v-else class="connecting">
        <div class="spinner" />
        <div>Connecting to game...</div>
      </div>
    </div>

    <!-- Sidebar -->
    <div class="sidebar">
      <div class="sidebar-panel">
        <div class="sidebar-title">Controls</div>
        <button class="back-btn" @click="goBack">← {{ $t("common.back") }}</button>
        <button class="new-game-btn" @click="createNewGame">🆕 New Game</button>
        <button
          v-if="canRequestHint"
          class="hint-btn"
          :disabled="hintLoading"
          data-test="hint-button"
          @click="requestHint"
        >
          💡 {{ hintLoading ? $t("help.hint.thinking") : $t("help.hint.button") }}
        </button>
      </div>

      <!-- ここから下は折りたためる（開閉は見る人ごとに覚える）。欄全体は縦にスクロールし、どの項目も切れない -->
      <!-- プレイヤーリスト -->
      <SidebarSection
        v-if="gameState?.players"
        title="Players"
        storage-key="players"
        :badge="playerEntries.length"
      >
        <div class="player-list">
          <div v-for="[role, id] in playerEntries" :key="role" class="player-row">
            <span class="player-role">{{ role }}</span>
            <span class="player-id">{{ getPlayerName(id) }}</span>
          </div>
        </div>
      </SidebarSection>

      <!-- Provably Fair 検証パネル（普段は見ないので既定で閉じる） -->
      <SidebarSection
        v-if="gameState?.prngConfig"
        :title="$t('common.provably_fair.title')"
        storage-key="provably-fair"
        :default-open="false"
      >
        <ProvablyFairPanel
          embedded
          :state="gameState"
          :room-id="roomId"
          :auth-token="props.authToken"
        />
      </SidebarSection>

      <!-- デバッグ情報（開発者モードのときだけ） -->
      <SidebarSection
        v-if="uiStore.devMode"
        title="Debug"
        storage-key="debug"
        class="debug-panel"
        data-test="debug-panel"
      >
        <details class="json-details">
          <summary>📋 Raw State</summary>
          <pre class="json-view-mini">{{ prettyState }}</pre>
        </details>
      </SidebarSection>

      <!-- チャットパネル（開いていれば残りの高さを使う） -->
      <div class="chat-container" :class="{ open: chatOpen }">
        <ChatPanel
          v-model:open="chatOpen"
          :messages="chatMessages"
          :is-player="isPlayer"
          :my-player-id="myPlayerId"
          :players="currentPlayersList"
          @send="onSendChat"
        />
      </div>
    </div>

    <!-- ヘルプ（この部屋の状態を渡して「この部屋のルール」を出す） -->
    <GameHelpDialog
      v-model="helpOpenModel"
      :game-type="gameType"
      :rules-version="roomRulesVersion"
      :state="gameState"
    />

    <!-- プライベートの部屋の PIN の入力（PIN が無い・違うと入れない） -->
    <v-dialog v-model="pinDialog" max-width="400" persistent>
      <v-card class="rounded-xl pa-4" data-testid="pin-dialog">
        <v-card-title class="text-h6 font-weight-bold text-center">
          🔒 {{ $t("rooms.private.pin_title") }}
        </v-card-title>
        <v-card-text>
          <p class="text-body-2 text-medium-emphasis mb-4">{{ $t("rooms.private.pin_desc") }}</p>
          <v-text-field
            v-model="pinInput"
            :label="$t('rooms.private.pin_label')"
            :error-messages="pinError ? $t(`rooms.private.pin_errors.${pinError}`) : undefined"
            inputmode="numeric"
            maxlength="6"
            autofocus
            variant="outlined"
            data-testid="pin-input"
            @keyup.enter="submitPin"
          />
        </v-card-text>
        <v-card-actions class="flex-column gap-2">
          <v-btn
            block
            color="primary"
            variant="flat"
            size="large"
            class="rounded-lg font-weight-bold"
            data-testid="pin-submit"
            @click="submitPin"
          >
            {{ $t("rooms.private.pin_submit") }}
          </v-btn>
          <v-btn block variant="text" @click="leavePinDialog">{{ $t("common.cancel") }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Notification Snackbar -->
    <v-snackbar v-model="showSnackbar" :color="snackbarColor" location="top" class="rounded-lg">
      {{ snackbarMsg }}
      <template #actions>
        <v-btn variant="text" @click="showSnackbar = false"> Close </v-btn>
      </template>
    </v-snackbar>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from "vue";
import { useRouter } from "vue-router";
import { SocketIoClient } from "../../network/SocketIoClient";
import ChatPanel from "@/components/ChatPanel.vue";
import SidebarSection from "@/components/game/SidebarSection.vue";
import { useRememberedOpen } from "@/composables/useRememberedOpen";
import ProvablyFairPanel from "@/components/game/ProvablyFairPanel.vue";
import GameBoardHost from "@/components/game/GameBoardHost.vue";
import GameHelpDialog from "@/components/help/GameHelpDialog.vue";
import { getGameCatalogEntry, getGameUI, hasGameBoard } from "@/games/registry";
import { useHelpMessages } from "@/help/helpMessages";
import { useI18n } from "vue-i18n";
import { useGameSound } from "@/sound/useGameSound";
import { useAuthStore } from "@/store/auth";
import { useUIStore } from "@/store/ui";
import { API_BASE_URL } from "@/config";
import { forgetRoomPin, isPinShaped, recallRoomPin, rememberRoomPin } from "@/rooms/roomPins";
import { downloadReplay, fetchReplayRecord, ReplayLoadError } from "@/replays/replayFile";
import {
  effectiveDeadline,
  isAsyncGame,
  type BaseGameState,
  type BaseGameAction,
} from "@engine/sdk";
import { formatRemaining, remainingUntil } from "@/asyncPlay/timeControl";

// この画面はゲーム種別を問わず動くので、エンジン共通の型で扱う。
// 具体的な State / Action 型は各盤面コンポーネント側が持つ。
type GameState = BaseGameState;
type GameAction = BaseGameAction;

const props = defineProps<{
  gameType: string;
  gameEmoji: string;
  gameName: string;
  authToken: string;
  roomId: string;
  spectate?: boolean;
  // Provably Fair: 参加時に自分が提出する seed（任意）
  joinSeed?: string;
  /** ヘルプを開いているか（v-model:help-open。開くボタンは親のアプリバーにある） */
  helpOpen?: boolean;
}>();

const emit = defineEmits<{
  (e: "back"): void;
  (e: "update:helpOpen", value: boolean): void;
}>();

const { t, te } = useI18n();
const { text: helpText } = useHelpMessages();
const helpOpenModel = computed({
  get: () => props.helpOpen ?? false,
  set: (value) => emit("update:helpOpen", value),
});

const roomId = ref(props.roomId);
const errorMsg = ref("");
const gameState = ref<GameState | null>(null);
// 直近の状態更新を生んだアクション（サーバーが同梱したときだけ。効果音の判定に使う）
const lastAction = ref<GameAction | null>(null);
// サーバー時計との差（締切カウントダウンと、リアルタイム系ゲームの予測に使う）
const clockSkew = ref(0);
// 部屋のルールの版（拡張機能を更新した後の古い部屋でも、その版の盤面を出す）
const roomRulesVersion = ref<string | undefined>(undefined);
// AI・ボットの席（人間の相手がいない対局でだけヒントを出せる）
const botPlayerIds = ref<string[]>([]);
// プライベートの部屋の PIN（部屋に入れたらサーバーが渡す。招待用に出す）と、入れなかったときの入力
const roomPin = ref<string | undefined>(undefined);
const pinDialog = ref(false);
const pinInput = ref("");
const pinError = ref<"PIN_REQUIRED" | "PIN_INVALID" | "RATE_LIMITED" | "PIN_FORMAT" | null>(null);
// ヒント（考えた局面の version ごと。局面が進んだら盤面に渡さない）
const hint = ref<{ version: number; action: GameAction } | null>(null);
const hintLoading = ref(false);
// 締切カウントダウン（サーバー時計との差を補正）
const now = ref(Date.now());
let clockTimer: ReturnType<typeof setInterval> | null = null;
// 締切はルールセットの turnDeadline と部屋の持ち時間（turnClock）の早い方
const remaining = computed(() => {
  const deadline = gameState.value ? effectiveDeadline(gameState.value) : undefined;
  if (deadline === undefined || !client) return null;
  const serverNow = now.value - clockSkew.value;
  return remainingUntil(deadline, serverNow);
});
const isAsync = computed(() => !!gameState.value && isAsyncGame(gameState.value));
const connectionStatus = ref("Connecting");
const showSnackbar = ref(false);
const snackbarMsg = ref("");
const snackbarColor = ref("info");

const authStore = useAuthStore();
const uiStore = useUIStore();
const displayNames = ref<Record<string, string>>({});

const chatOpen = useRememberedOpen("sidebar.chat", true);
const chatMessages = ref<
  {
    userId: string;
    displayName?: string;
    message: string;
    channel: "public" | "private";
    timestamp: string;
  }[]
>([]);

const getPlayerName = (id: string | null): string => {
  if (!id) return "waiting...";
  if (id === myPlayerId.value && authStore.displayName) {
    return authStore.displayName;
  }
  if (displayNames.value[id]) {
    return displayNames.value[id];
  }
  return id;
};

// 盤面は拡張機能の画面定義（ui.board）から GameBoardHost が読み込む
const hasBoard = computed(() => hasGameBoard(props.gameType));

let client: SocketIoClient<GameState, GameAction>;

const statusClass = computed(() => ({
  connected: connectionStatus.value === "Connected",
  disconnected: connectionStatus.value !== "Connected",
}));

const prettyState = computed(() => JSON.stringify(gameState.value, null, 2));

const playerEntries = computed<[string, string | null][]>(() => {
  if (!gameState.value?.players) return [];
  return Object.entries(gameState.value.players) as [string, string | null][];
});

const gameMinPlayers = computed(() => getGameCatalogEntry(props.gameType)?.minPlayers ?? 0);

const currentPlayerCount = computed(() => {
  if (!gameState.value?.players) return 0;
  return Object.values(gameState.value.players).filter((p) => p !== null).length;
});

const myPlayerId = computed(() => {
  return localStorage.getItem("game_username") || "";
});

const isMyTurn = computed(() => {
  if (!gameState.value || gameState.value.status !== "PLAYING" || !isPlayer.value) return false;
  return gameState.value.activePlayers?.includes(myPlayerId.value);
});

const isPlayer = computed(() => {
  if (!gameState.value?.players) return false;
  return Object.values(gameState.value.players).includes(myPlayerId.value);
});

// ヒント: 盤面がヒントを描けるゲーム（ui.help.hints）で、自分の手番で、人間の相手がいないとき
const canRequestHint = computed(() => {
  if (!getGameUI(props.gameType, roomRulesVersion.value)?.help?.hints || !isMyTurn.value) {
    return false;
  }
  const bots = new Set(botPlayerIds.value);
  return Object.values(gameState.value?.players ?? {}).every(
    (id) => id === null || id === myPlayerId.value || bots.has(id),
  );
});
const boardHint = computed(() =>
  hint.value && hint.value.version === (gameState.value?.version ?? 0)
    ? hint.value.action
    : undefined,
);

function requestHint() {
  hintLoading.value = true;
  client.requestHint();
}

function notify(message: string, color: string) {
  snackbarMsg.value = message;
  snackbarColor.value = color;
  showSnackbar.value = true;
}

const currentPlayersList = computed(() => {
  if (!gameState.value?.players) return [];
  return Object.values(gameState.value.players).filter(Boolean) as string[];
});

// 効果音・BGM（ゲームごとの定義は拡張機能の ui.sound、共通音は src/sound/common.ts）
useGameSound({
  gameType: props.gameType,
  state: gameState,
  lastAction,
  // 着席していなければ観戦者扱い（手番音・勝敗音を鳴らさない）
  myPlayerId: () => (isPlayer.value ? myPlayerId.value : "SPECTATOR"),
  mode: "live",
});

onMounted(() => {
  client = new SocketIoClient<GameState, GameAction>(API_BASE_URL, props.authToken);
  client.onStateUpdate = (state, meta) => {
    clockSkew.value = client.clockSkew;
    // watch(gameState) で参照するので state より先に入れる
    lastAction.value = meta?.action ?? null;
    gameState.value = state;
    connectionStatus.value = "Connected";
    errorMsg.value = "";
  };
  client.onError = (msg) => {
    if (msg.includes("has left the game")) {
      snackbarMsg.value = msg;
      snackbarColor.value = "warning";
      showSnackbar.value = true;
    } else {
      errorMsg.value = msg;
    }
  };

  client.onMetadataUpdate = (meta) => {
    if (meta.displayNames) {
      displayNames.value = { ...displayNames.value, ...meta.displayNames };
    }
  };

  client.onChatMessage = (chat) => {
    chatMessages.value.push(chat);
    if (chat.userId && chat.displayName) {
      displayNames.value[chat.userId] = chat.displayName;
    }
  };

  // 部屋を作ったときのルールの版（state-update より先に届く）。盤面はその版のものを出す
  client.onRoomInfo = (info) => {
    roomRulesVersion.value = info.rulesVersion;
    botPlayerIds.value = info.botPlayerIds ?? [];
    roomPin.value = info.private ? info.pin : undefined;
    pinDialog.value = false;
  };

  // プライベートの部屋に入れなかった（PIN が無い・違う・試しすぎ）。PIN を聞いて入り直す
  client.onJoinDenied = (event) => {
    if (event.gameId !== props.roomId) return;
    if (event.code !== "PIN_REQUIRED") forgetRoomPin(props.roomId);
    pinError.value = event.code === "PIN_REQUIRED" && !pinInput.value ? null : event.code;
    connectionStatus.value = "Private room";
    pinDialog.value = true;
  };

  // 自分の手が拒否された理由（ゲームの文言 → ホスト共通の文言 → サーバーの英語の順）
  client.onActionRejected = (event) => {
    const reason =
      event.scope === "game"
        ? helpText(props.gameType, `rejections.${event.code}`, event.params)
        : undefined;
    const common = `help.rejections.${event.scope === "engine" ? event.code : "INVALID"}`;
    notify(reason ?? (te(common) ? t(common) : event.message), "warning");
  };

  client.onHint = (event) => {
    hintLoading.value = false;
    if (event.gameId !== props.roomId) return;
    hint.value = { version: event.version, action: event.action };
  };
  client.onHintUnavailable = (event) => {
    hintLoading.value = false;
    if (event.gameId !== props.roomId) return;
    notify(t(`help.hint_unavailable.${event.code}`), "info");
  };

  connectToRoom(recallRoomPin(props.roomId));
  clockTimer = setInterval(() => {
    now.value = Date.now();
  }, 250);
});

/** 部屋に入る（プライベートの部屋なら PIN を付けて。再接続でも同じ条件で入り直す） */
function connectToRoom(pin?: string) {
  client.connect(props.roomId, {
    asSpectator: !!props.spectate,
    clientSeed: props.joinSeed || undefined,
    ...(pin ? { pin } : {}),
  });
}

function submitPin() {
  if (!isPinShaped(pinInput.value)) {
    pinError.value = "PIN_FORMAT";
    return;
  }
  pinError.value = null;
  rememberRoomPin(props.roomId, pinInput.value);
  connectToRoom(pinInput.value.trim());
}

// --- 終局後のリプレイ ---
const savingReplay = ref(false);

function openReplay() {
  router.push(`/replay/${props.gameType}/${props.roomId}`);
}

/** 終局した対局の記録をサーバーから取り、ファイルとして保存する */
async function saveReplay() {
  savingReplay.value = true;
  try {
    const record = await fetchReplayRecord(props.roomId, props.authToken ?? "");
    const name = downloadReplay(record, props.gameType);
    notify(t("replay.file.saved", { name }), "success");
  } catch (err) {
    const code = err instanceof ReplayLoadError ? err.code : "FAILED";
    notify(t(`replay.errors.${code}`, err instanceof ReplayLoadError ? err.params : {}), "error");
  } finally {
    savingReplay.value = false;
  }
}

function leavePinDialog() {
  pinDialog.value = false;
  router.push(`/rooms/${props.gameType}`);
}

// Removed joinAsSpectator as it is now handled in RoomListView

onUnmounted(() => {
  if (clockTimer) clearInterval(clockTimer);
  client?.disconnect();
});

const router = useRouter();

async function createNewGame() {
  try {
    connectionStatus.value = "Creating...";
    const id = await client.createGame({
      type: props.gameType.toUpperCase().replace("-", "_"),
    });
    router.push(`/game/${props.gameType}/${id}`);
  } catch {
    errorMsg.value = "Failed to create game";
    connectionStatus.value = "Error";
  }
}

function goBack() {
  if (client && props.roomId) {
    client.leaveGame(props.roomId);
  }
  emit("back");
}

function onGameAction(action: GameAction) {
  client.sendAction(action);
}

function onSendChat({
  message,
  channel,
  recipientId,
}: {
  message: string;
  channel: "public" | "private";
  recipientId?: string;
}) {
  client.sendChat(message, channel, recipientId);
}
</script>

<style scoped>
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=JetBrains+Mono&display=swap");

.generic-view {
  display: flex;
  width: 100%;
  height: 100%;
  background: rgb(var(--v-theme-background));
  font-family: "Inter", sans-serif;
  color: rgb(var(--v-theme-on-background));
  overflow: hidden;
}

/* === Main Panel === */
.panel {
  flex: 1;
  padding: 24px 32px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.panel-header {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 20px;
  flex-shrink: 0;
}
.game-title {
  font-size: 1.4rem;
  font-weight: 700;
  color: rgb(var(--v-theme-primary));
}
.finished-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  margin-bottom: 8px;
  border-radius: 8px;
  background: rgba(var(--v-theme-primary), 0.08);
}
.finished-label {
  font-size: 0.85rem;
  margin-right: auto;
}
.room-pin {
  font-size: 0.85rem;
  font-weight: 600;
}
.room-pin .pin-value {
  font-family: "JetBrains Mono", monospace;
  letter-spacing: 0.15em;
  color: rgb(var(--v-theme-primary));
  user-select: all;
}
.room-id {
  font-size: 0.8rem;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.7;
}
.room-id span {
  font-family: "JetBrains Mono", monospace;
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-on-surface), 0.05);
  padding: 2px 6px;
  border-radius: 4px;
}

.status-pill {
  padding: 3px 10px;
  border-radius: 50px;
  font-size: 0.7rem;
  font-weight: 600;
}
.status-pill.connected {
  background: rgba(var(--v-theme-success), 0.15);
  color: rgb(var(--v-theme-success));
}
.status-pill.disconnected {
  background: rgba(var(--v-theme-warning), 0.15);
  color: rgb(var(--v-theme-warning));
}

.error-banner {
  background: rgba(var(--v-theme-error), 0.1);
  border: 1px solid rgba(var(--v-theme-error), 0.3);
  border-radius: 10px;
  padding: 10px 16px;
  color: rgb(var(--v-theme-error));
  margin-bottom: 16px;
  font-size: 0.85rem;
}

.game-container {
  flex: 1;
  min-height: 0;
  position: relative;
}

/* === Default State Block === */
.state-block {
  background: rgba(var(--v-theme-surface), 0.5);
  border: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  border-radius: 16px;
  padding: 24px;
}
.state-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}
.tag {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 1px;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.6;
}
.status-badge {
  padding: 2px 10px;
  border-radius: 50px;
  font-size: 0.75rem;
  font-weight: 700;
}
.status-badge.PLAYING {
  background: rgba(var(--v-theme-primary), 0.2);
  color: rgb(var(--v-theme-primary));
}
.status-badge.FINISHED {
  background: rgba(var(--v-theme-warning), 0.2);
  color: rgb(var(--v-theme-warning));
}

.current-player {
  font-size: 0.9rem;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.8;
  margin-bottom: 8px;
}
.game-message {
  font-size: 1rem;
  color: rgb(var(--v-theme-secondary));
  margin-bottom: 14px;
}

.json-view {
  font-family: "JetBrains Mono", monospace;
  font-size: 0.75rem;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.9;
  background: rgba(var(--v-theme-on-surface), 0.05);
  border-radius: 10px;
  padding: 16px;
  overflow: auto;
  white-space: pre-wrap;
}

/* === Connecting === */
.connecting {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding-top: 80px;
  color: rgb(var(--v-theme-on-background));
  opacity: 0.6;
}
.spinner {
  width: 40px;
  height: 40px;
  border: 3px solid rgba(var(--v-theme-primary), 0.2);
  border-top-color: rgb(var(--v-theme-primary));
  border-radius: 50%;
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* === Sidebar === */
.sidebar {
  width: 280px;
  min-width: 280px;
  border-left: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  /* 項目が多い・長い（人数の多いゲーム・終局後の検証）ときは欄ごとスクロールする（チャットが切れないように） */
  overflow-x: hidden;
  overflow-y: auto;
  background: rgba(var(--v-theme-surface), 0.5);
}

.sidebar-panel {
  flex-shrink: 0;
  background: rgba(var(--v-theme-surface), 0.6);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 12px;
  padding: 16px;
}
.sidebar-title {
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 1px;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.6;
  margin-bottom: 12px;
  font-weight: 700;
}

.back-btn,
.new-game-btn,
.hint-btn {
  width: 100%;
  padding: 10px 12px;
  border-radius: 10px;
  border: none;
  cursor: pointer;
  font-size: 0.82rem;
  font-weight: 600;
  margin-bottom: 8px;
  transition: all 0.2s ease;
}
.back-btn {
  background: rgba(var(--v-theme-on-surface), 0.05);
  color: rgb(var(--v-theme-on-surface));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.back-btn:hover {
  background: rgba(var(--v-theme-on-surface), 0.1);
  transform: translateY(-1px);
}
.new-game-btn {
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
  box-shadow: 0 4px 12px rgba(var(--v-theme-primary), 0.3);
}
.new-game-btn:hover {
  opacity: 0.9;
  transform: translateY(-1px);
  box-shadow: 0 6px 16px rgba(var(--v-theme-primary), 0.4);
}
.hint-btn {
  background: rgba(var(--v-theme-warning), 0.15);
  color: rgb(var(--v-theme-on-surface));
  border: 1px solid rgba(var(--v-theme-warning), 0.5);
}
.hint-btn:hover:not(:disabled) {
  background: rgba(var(--v-theme-warning), 0.25);
  transform: translateY(-1px);
}
.hint-btn:disabled {
  opacity: 0.6;
  cursor: progress;
}

.player-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.8rem;
  padding: 6px 0;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.player-row:last-child {
  border-bottom: none;
}
.player-role {
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.8;
  font-weight: 600;
}
.player-id {
  font-family: "JetBrains Mono", monospace;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.6;
  font-size: 0.7rem;
}

/* === Waiting Overlay === */
.waiting-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(var(--v-theme-background), 0.95);
  backdrop-filter: blur(12px);
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 16px;
  border: 1px solid rgba(var(--v-theme-primary), 0.3);
}

.waiting-content {
  text-align: center;
  color: rgb(var(--v-theme-on-background));
}

.waiting-content h3 {
  margin: 20px 0 10px;
  font-size: 1.5rem;
  font-weight: 700;
}

.waiting-content p {
  color: rgb(var(--v-theme-on-background));
  opacity: 0.8;
  font-size: 1rem;
}

.player-count {
  font-family: "JetBrains Mono", monospace;
  color: rgb(var(--v-theme-primary));
  font-weight: 700;
  font-size: 1.2rem;
  margin-top: 8px;
  display: inline-block;
}

.loader-ring {
  display: inline-block;
  width: 80px;
  height: 80px;
  border: 4px solid rgba(var(--v-theme-primary), 0.1);
  border-radius: 50%;
  border-top-color: rgb(var(--v-theme-primary));
  animation: spin 1s ease-in-out infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.json-details summary {
  cursor: pointer;
  font-size: 0.75rem;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.6;
  user-select: none;
}
.json-view-mini {
  font-family: "JetBrains Mono", monospace;
  font-size: 0.65rem;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.8;
  background: rgba(var(--v-theme-on-surface), 0.05);
  border-radius: 8px;
  padding: 10px;
  overflow: auto;
  max-height: 200px;
  margin-top: 8px;
}

/* === Turn Notification === */
.deadline-badge {
  position: absolute;
  top: 20px;
  right: 20px;
  z-index: 1000;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(var(--v-theme-surface), 0.9);
  color: rgb(var(--v-theme-on-surface));
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  pointer-events: none;
}
.deadline-badge.urgent {
  background: rgb(var(--v-theme-error));
  color: rgb(var(--v-theme-on-error));
}

.turn-notification {
  position: absolute;
  top: 20px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 1000;
  pointer-events: none;
}

.chat-container {
  flex: none;
  display: flex;
  flex-direction: column;
}
/* 開いているチャットは残りの高さを使う。狭ければ最低の高さを保ち、欄のほうをスクロールさせる */
.chat-container.open {
  flex: 1 0 200px;
}
/* 人数の多いゲームでもチャットの場所を残すよう、一覧は画面の高さの 1/4 までにして中でスクロールする */
.player-list {
  max-height: 25vh;
  overflow-y: auto;
}
.chat-container > * {
  flex: 1;
  min-height: 0;
}

.turn-content {
  background: linear-gradient(135deg, rgb(var(--v-theme-primary)), rgb(var(--v-theme-secondary)));
  color: white;
  padding: 12px 24px;
  border-radius: 50px;
  box-shadow: 0 8px 32px rgba(var(--v-theme-primary), 0.4);
  display: flex;
  align-items: center;
  gap: 12px;
  font-weight: 700;
  font-size: 1.1rem;
  letter-spacing: 0.5px;
  border: 2px solid rgba(255, 255, 255, 0.2);
}

.turn-icon {
  animation: pulse 2s infinite;
}

@keyframes pulse {
  0% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.2);
    opacity: 0.8;
  }
  100% {
    transform: scale(1);
    opacity: 1;
  }
}

/* Transitions */
.slide-fade-enter-active {
  transition: all 0.3s ease-out;
}
.slide-fade-leave-active {
  transition: all 0.3s cubic-bezier(1, 0.5, 0.8, 1);
}
.slide-fade-enter-from,
.slide-fade-leave-to {
  transform: translate(-50%, -20px);
  opacity: 0;
}

.turn-content {
  white-space: nowrap;
}

@keyframes turn-notification-fade {
  to {
    opacity: 0;
    visibility: hidden;
  }
}

/* === 狭い画面（スマホ・タブレット縦）: 盤面とサイドバーを縦に積む ===
   盤面は .game-container の高さに合わせて描くので、盤面の領域（.panel）に画面 1 枚分の高さを与え、
   操作・プレイヤー・チャットはその下にスクロールで出す */
@media (max-width: 959.98px) {
  .generic-view {
    flex-direction: column;
    overflow-x: hidden;
    overflow-y: auto;
  }
  .panel {
    flex: none;
    height: 100%;
    padding: 8px 8px 12px;
    overflow: hidden;
  }
  .panel-header {
    flex-wrap: wrap;
    gap: 6px 10px;
    margin-bottom: 8px;
  }
  .game-title {
    font-size: 1.1rem;
  }
  /* 部屋 ID（UUID）は 2 行目に 1 行で出し、収まらなければ省略する */
  .room-id {
    order: 1;
    flex-basis: 100%;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sidebar {
    width: 100%;
    min-width: 0;
    border-left: none;
    border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
    padding: 12px;
    overflow: visible;
  }
  /* 盤面の上端（点数・名前）に重なるので、知らせたら数秒で消す */
  .turn-notification {
    top: 8px;
    animation: turn-notification-fade 0.4s ease 2.5s forwards;
  }
  .turn-content {
    padding: 8px 16px;
    gap: 8px;
    font-size: 0.95rem;
  }
  .deadline-badge {
    top: 8px;
    right: 8px;
  }
}
</style>
