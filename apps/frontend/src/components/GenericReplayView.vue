<template>
  <div class="generic-replay-view">
    <div class="panel">
      <div class="panel-header">
        <div class="game-title">🎬 REPLAY: {{ gameEmoji }} {{ $t(`games.${gameType}.name`) }}</div>
        <div v-if="recordId" class="room-id">
          📁 Record ID: <span>{{ recordId }}</span>
        </div>
        <v-spacer />
        <!-- 見ている記録をファイルに保存する（部屋が片付けられた後も、読み込めば見られる） -->
        <v-btn
          v-if="gameRecord"
          size="small"
          variant="tonal"
          prepend-icon="mdi-content-save"
          data-testid="replay-save"
          @click="saveRecord"
        >
          {{ $t("replay.file.save") }}
        </v-btn>
        <v-btn
          size="small"
          variant="text"
          prepend-icon="mdi-folder-open"
          data-testid="replay-load"
          @click="triggerFileUpload"
        >
          {{ $t("replay.file.load") }}
        </v-btn>
        <SoundMenu />
      </div>

      <div v-if="loading" class="connecting">
        <div class="spinner" />
        <div>Loading Replay Engine...</div>
      </div>

      <div v-else-if="errorMsg" class="error-banner">⚠️ {{ errorMsg }}</div>

      <!-- ファイルの読み込み（保存したリプレイ） -->
      <div v-else-if="!gameRecord" class="upload-prompt" data-testid="replay-upload-prompt">
        <div class="upload-icon">📁</div>
        <div class="upload-text">{{ $t("replay.file.load_prompt") }}</div>
        <v-btn color="primary" prepend-icon="mdi-upload" @click="triggerFileUpload">
          {{ $t("replay.file.load") }}
        </v-btn>
      </div>

      <div v-else-if="gameRecord && ruleset" class="game-container">
        <BranchReplayViewer
          :record="gameRecord"
          :ruleset="ruleset"
          :game-type="gameType"
          :rules-version="recordRulesVersion"
          :record-id="recordId"
          :play-speed-ms="800"
          @step="onReplayStep"
        >
          <template #default="{ state, myPlayerId, onAction }">
            <GameBoardHost
              v-if="hasBoard"
              :game-type="gameType"
              :rules-version="recordRulesVersion"
              :state="state"
              :game-id="recordId ?? 'replay'"
              :my-player-id="myPlayerId"
              @action="onAction"
            />

            <div v-else class="state-block">
              <pre class="json-view">{{ JSON.stringify(state, null, 2) }}</pre>
            </div>
          </template>
        </BranchReplayViewer>
      </div>

      <!-- ファイルの選択（読み込みのボタンから開く） -->
      <input
        ref="fileInput"
        type="file"
        accept=".json,application/json"
        class="d-none"
        data-testid="replay-file-input"
        @change="onFileSelected"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import BranchReplayViewer from "@/components/replay/BranchReplayViewer.vue";
import SoundMenu from "@/components/SoundMenu.vue";
import type { ReplayStepEvent } from "@/components/replayEvents";
import GameBoardHost from "@/components/game/GameBoardHost.vue";
import { hasReplayBoard } from "@/games/registry";
import { ensureRemoteGameVersion } from "@/extensionBundles/remoteExtensions";
import { useGameSound } from "@/sound/useGameSound";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "vue-i18n";
import {
  downloadReplay,
  fetchReplayRecord,
  handOffRecord,
  parseReplayFile,
  ReplayLoadError,
  takeHandedOffRecord,
} from "@/replays/replayFile";
import { useRouter } from "vue-router";
import { gameRegistry } from "@engine/extension-host";
import {
  LEGACY_RULES_VERSION,
  type GameRecord,
  type GameRuleset,
  type BaseGameState,
  type BaseGameAction,
} from "@engine/sdk";

const props = defineProps<{
  gameType: string;
  gameEmoji: string;
  recordId?: string; // Made optional so file upload is natural
}>();

defineEmits<{ (e: "back"): void }>();

const loading = ref(true);
const errorMsg = ref("");
type AnyGameRecord = GameRecord<BaseGameState, BaseGameAction>;
const gameRecord = ref<AnyGameRecord | null>(null);
const ruleset = ref<GameRuleset<BaseGameState, BaseGameAction> | null>(null);
// 再生している記録のルールの版（盤面もその版のものを出す）
const recordRulesVersion = ref<string | undefined>(undefined);

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const fileInput = ref<HTMLInputElement | null>(null);

// 盤面は拡張機能の画面定義（ui.board）から GameBoardHost が読み込む（replay: false のゲームは JSON 表示）
const hasBoard = computed(() => hasReplayBoard(props.gameType));

// 効果音: 1 手ずつ進んだときだけ鳴らす（シークで飛んだときは鳴らさない）。BGM はリプレイでは流さない
const replayState = ref<BaseGameState | null>(null);
const replayAction = ref<BaseGameAction | null>(null);
let steppedForward = false;
useGameSound({
  gameType: props.gameType,
  state: replayState,
  lastAction: replayAction,
  myPlayerId: () => "SPECTATOR",
  mode: "replay",
  shouldPlay: () => steppedForward,
});
const onReplayStep = (ev: ReplayStepEvent) => {
  steppedForward = ev.step === ev.prevStep + 1;
  replayAction.value = ev.action;
  replayState.value = ev.state;
};

onMounted(async () => {
  try {
    const definition = gameRegistry.getDefinition(props.gameType);
    if (!definition) throw new Error("Unknown game type");
    ruleset.value = definition.ruleset;
    loading.value = false;

    // recordId がある場合は API から取得を試みる。無ければ、別のゲームの画面で読み込んだファイルを受け取る
    if (props.recordId) {
      fetchGameRecord(props.recordId);
    } else {
      const handed = takeHandedOffRecord(props.gameType);
      if (handed) {
        await prepareRecord(handed);
        gameRecord.value = handed;
      }
    }
  } catch (e) {
    errorMsg.value = errorText(e) || "Failed to load replay";
    loading.value = false;
  }
});

/**
 * 記録を再生するルールを用意する。リプレイは記録したときの版のルールでアクションを適用し直すので、
 * その版（無ければメジャーが同じ版）を使う。拡張機能を更新していれば、サーバーから古い版のバンドルを読み込む。
 * 別のゲームの記録・動かせる版が無い記録は再生しない（途中で不正な手になり、再現が崩れる）
 */
const prepareRecord = async (record: AnyGameRecord): Promise<void> => {
  if (record.gameType && record.gameType !== props.gameType) {
    throw new Error(`This record is for "${record.gameType}", not "${props.gameType}".`);
  }
  const version = record.rulesVersion ?? LEGACY_RULES_VERSION;
  if (!gameRegistry.getDefinitionVersion(props.gameType, version)) {
    await ensureRemoteGameVersion(props.gameType, version);
  }
  const definition = gameRegistry.resolveDefinition(props.gameType, version);
  if (!definition) {
    const installed = gameRegistry.getDefinition(props.gameType)?.version ?? "?";
    throw new Error(
      `This record was made with rules v${version}, ` +
        `which no installed version (current v${installed}) can replay.`,
    );
  }
  ruleset.value = definition.ruleset;
  recordRulesVersion.value = version;
};

const { t } = useI18n();
const router = useRouter();

/** 読み込めなかった理由の文言 */
const loadErrorText = (err: unknown): string =>
  err instanceof ReplayLoadError
    ? t(`replay.errors.${err.code}`, err.params)
    : errorText(err) || t("replay.errors.FAILED", { status: "?" });

const fetchGameRecord = async (id: string) => {
  loading.value = true;
  errorMsg.value = "";
  try {
    const data = await fetchReplayRecord(id, useAuthStore().token ?? "");
    await prepareRecord(data);
    gameRecord.value = data;
  } catch (err) {
    console.error("Fetch error:", err);
    errorMsg.value = loadErrorText(err);
  } finally {
    loading.value = false;
  }
};

const saveRecord = () => {
  if (gameRecord.value) downloadReplay(gameRecord.value, props.gameType);
};

const triggerFileUpload = () => {
  fileInput.value?.click();
};

const onFileSelected = (event: Event) => {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const parsed = parseReplayFile(e.target?.result as string);
      // 別のゲームの記録なら、そのゲームのリプレイの画面で開き直す（ルール・盤面がゲームごとに違う）
      if (parsed.gameType && parsed.gameType !== props.gameType) {
        if (!gameRegistry.getDefinition(parsed.gameType)) {
          throw new Error(t("replay.errors.UNKNOWN_GAME", { type: parsed.gameType }));
        }
        handOffRecord(parsed.gameType, parsed);
        await router.push(`/replay/${parsed.gameType}`);
        return;
      }
      await prepareRecord(parsed);
      gameRecord.value = parsed;
      errorMsg.value = "";
    } catch (err) {
      errorMsg.value = loadErrorText(err);
    }
  };
  reader.onerror = () => {
    errorMsg.value = t("replay.errors.INVALID_FILE");
  };
  reader.readAsText(file);

  // Reset input
  if (target) {
    target.value = "";
  }
};
</script>

<style scoped>
/* 画面いっぱいに広げ、盤面（高さ 100% で描く盤面が多い）に高さを渡す */
.generic-replay-view {
  display: flex;
  flex-direction: column;
  height: 100vh;
}

.panel {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 8px 16px 0;
}

.game-container {
  flex: 1;
  min-height: 0;
  position: relative;
}

.panel-header {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 12px;
}

.upload-prompt {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 64px 24px;
  text-align: center;
  background: rgba(var(--v-theme-surface), 0.5);
  border: 2px dashed rgba(var(--v-theme-on-surface), 0.2);
  border-radius: 16px;
  margin: 24px;
}

.upload-icon {
  font-size: 64px;
  margin-bottom: 16px;
  opacity: 0.8;
}

.upload-text {
  font-size: 1.2rem;
  margin-bottom: 24px;
  color: rgba(var(--v-theme-on-surface), 0.8);
}
</style>
