<template>
  <v-app>
    <!-- Top App Bar -->
    <v-app-bar flat border="none" color="surface">
      <v-btn icon="mdi-arrow-left" variant="text" @click="back" />
      <v-app-bar-title class="font-weight-bold">
        <GameIcon :type="gameType" /> {{ translatedGameName }}
        <template v-if="!mobile">{{ $t("common.rooms") }}</template>
      </v-app-bar-title>

      <ThemeSwitcher :class="{ 'mr-2': !mobile }" />
      <LanguageSwitcher />

      <!-- 保存したリプレイのファイルを開く -->
      <v-btn
        icon="mdi-movie-open-play-outline"
        variant="text"
        :title="$t('replay.file.open_file')"
        data-testid="open-replay-file"
        @click="router.push(`/replay/${gameType}`)"
      />
      <v-btn
        icon="mdi-help-circle-outline"
        variant="text"
        :class="{ 'mr-2': !mobile }"
        @click="showHelp = true"
      />

      <div v-if="!mobile" class="px-4 text-body-2 text-medium-emphasis">
        {{ $t("common.logged_in_as", { username: authStore.username }) }}
      </div>
    </v-app-bar>

    <v-main class="menu-main">
      <v-container class="pa-3 pa-sm-6" fluid>
        <v-row justify="center">
          <v-col cols="12" md="10" lg="8">
            <div class="d-flex flex-wrap align-center gap-4 mb-6 mb-sm-8">
              <div class="room-heading">
                <h1 class="text-h4 text-sm-h3 font-weight-bold mb-2">
                  {{ translatedGameName }}
                </h1>
                <p class="text-body-1 text-medium-emphasis">
                  {{ translatedGameDescription }}
                </p>
              </div>
              <v-spacer />
              <div class="d-flex gap-2 flex-shrink-0">
                <v-menu>
                  <template #activator="{ props }">
                    <v-btn
                      v-bind="props"
                      color="primary"
                      size="large"
                      prepend-icon="mdi-plus"
                      append-icon="mdi-menu-down"
                      class="rounded-lg font-weight-bold"
                      :loading="creating"
                    >
                      {{ $t("common.create_new_room") }}
                    </v-btn>
                  </template>
                  <v-list>
                    <v-list-item data-testid="create-human" @click="requestCreate()">
                      <template #prepend>
                        <v-icon icon="mdi-account-multiple" class="mr-2" />
                      </template>
                      <v-list-item-title>Play with Human</v-list-item-title>
                    </v-list-item>
                    <v-list-item data-testid="create-ai" @click="requestCreate('random')">
                      <template #prepend>
                        <v-icon icon="mdi-robot-outline" class="mr-2" />
                      </template>
                      <v-list-item-title>Quick AI Match (Random)</v-list-item-title>
                    </v-list-item>
                    <v-list-item
                      data-testid="create-private"
                      @click="requestCreate(undefined, { private: true })"
                    >
                      <template #prepend>
                        <v-icon icon="mdi-lock-outline" class="mr-2" />
                      </template>
                      <v-list-item-title>{{ $t("rooms.private.create_menu") }}</v-list-item-title>
                    </v-list-item>
                    <v-list-item data-testid="create-async" @click="requestAsyncCreate()">
                      <template #prepend>
                        <v-icon icon="mdi-calendar-clock" class="mr-2" />
                      </template>
                      <v-list-item-title>{{ $t("common.async_play.menu") }}</v-list-item-title>
                    </v-list-item>
                    <v-divider class="my-1" />
                    <v-list-item @click="openCustomSetup()">
                      <template #prepend>
                        <v-icon icon="mdi-cog" class="mr-2" />
                      </template>
                      <v-list-item-title>Custom Match Setup...</v-list-item-title>
                    </v-list-item>
                  </v-list>
                </v-menu>
                <v-btn
                  variant="outlined"
                  size="large"
                  icon="mdi-refresh"
                  class="rounded-lg ml-2"
                  @click="fetchRooms"
                />
              </div>
            </div>

            <v-divider class="mb-6 mb-sm-8" />

            <div v-if="loading" class="text-center pa-12">
              <v-progress-circular indeterminate color="primary" size="64" />
              <div class="mt-4 text-body-1 text-medium-emphasis">
                {{ $t("common.finding_rooms") }}
              </div>
            </div>

            <v-row v-else-if="rooms.length > 0">
              <v-col v-for="room in rooms" :key="room.id" cols="12" sm="6" md="4">
                <v-card class="room-card rounded-xl pa-4" border="none">
                  <v-card-item>
                    <template #prepend>
                      <v-icon
                        :icon="room.private ? 'mdi-lock' : 'mdi-door-open'"
                        :color="room.private ? 'warning' : 'primary'"
                        size="32"
                        :data-testid="room.private ? 'room-private' : undefined"
                      />
                    </template>
                    <v-card-title class="text-h6 font-weight-bold mb-1">
                      {{ $t("common.room_no", { id: room.id.slice(0, 4) }) }}
                    </v-card-title>
                    <v-card-subtitle class="text-truncate">ID: {{ room.id }}</v-card-subtitle>
                  </v-card-item>

                  <v-card-text class="py-4">
                    <div class="d-flex align-center">
                      <v-chip
                        v-if="room.status === 'FINISHED'"
                        prepend-icon="mdi-flag-checkered"
                        variant="tonal"
                        size="small"
                        class="rounded-lg mr-2"
                        data-testid="room-finished"
                      >
                        {{ $t("replay.finished") }}
                      </v-chip>
                      <v-chip
                        prepend-icon="mdi-account-group"
                        color="secondary"
                        variant="tonal"
                        size="small"
                        class="rounded-lg"
                      >
                        {{
                          $t("common.players_joined", {
                            count: room.playerCount,
                          })
                        }}
                      </v-chip>
                    </div>
                  </v-card-text>

                  <v-card-actions class="flex-column gap-2">
                    <!-- 終局した部屋: 自動で片付けられるまでリプレイを見られる -->
                    <v-btn
                      v-if="room.status === 'FINISHED'"
                      block
                      color="secondary"
                      variant="tonal"
                      prepend-icon="mdi-movie-open-play"
                      class="rounded-lg font-weight-bold ma-0"
                      data-testid="room-replay"
                      @click="router.push(`/replay/${gameType}/${room.id}`)"
                    >
                      {{ $t("replay.file.open") }}
                    </v-btn>
                    <v-btn
                      block
                      color="primary"
                      variant="tonal"
                      class="rounded-lg font-weight-bold ma-0"
                      @click="joinRoom(room.id, !!room.private)"
                    >
                      {{ $t("common.join_match") }}
                    </v-btn>
                  </v-card-actions>
                </v-card>
              </v-col>
            </v-row>

            <v-sheet
              v-else
              class="text-center pa-6 pa-sm-12 rounded-xl empty-sheet"
              border="none"
              color="transparent"
            >
              <v-icon icon="mdi-ghost-off" size="64" color="medium-emphasis" class="mb-4" />
              <h2 class="text-h5 font-weight-bold mb-2">
                {{ $t("common.no_active_rooms") }}
              </h2>
              <p class="text-body-1 text-medium-emphasis mb-6">
                {{ $t("common.be_the_first") }}
              </p>
              <v-btn color="primary" variant="flat" @click="requestCreate()">
                {{ $t("common.create_first_room") }}
              </v-btn>
            </v-sheet>
          </v-col>
        </v-row>
      </v-container>
    </v-main>

    <!-- Help Dialog -->
    <GameHelpDialog v-model="showHelp" :game-type="gameType" />

    <!-- Join Mode Dialog -->
    <v-dialog v-model="showJoinDialog" max-width="400">
      <v-card class="rounded-xl pa-4">
        <v-card-title class="text-h5 font-weight-bold text-center">
          {{ $t("common.join_room") }}
        </v-card-title>
        <v-card-text class="text-center text-medium-emphasis">
          {{ $t("common.choose_join_mode") }}
          <v-text-field
            v-if="selectedRoomPrivate"
            v-model="joinPin"
            :label="$t('rooms.private.pin_label')"
            :hint="$t('rooms.private.pin_desc')"
            :error-messages="joinPinError ? $t('rooms.private.pin_errors.PIN_FORMAT') : undefined"
            persistent-hint
            inputmode="numeric"
            maxlength="6"
            prepend-inner-icon="mdi-lock"
            density="compact"
            variant="outlined"
            class="rounded-lg mt-4 text-left"
            data-testid="join-pin-input"
          />
          <v-text-field
            v-if="usesRng"
            v-model="joinSeed"
            :label="$t('common.provably_fair.seed_input_label')"
            :hint="$t('common.provably_fair.seed_input_hint')"
            persistent-hint
            density="compact"
            variant="outlined"
            class="rounded-lg mt-4 text-left"
            data-testid="join-seed-input"
          />
        </v-card-text>
        <v-card-actions class="flex-column gap-2 mt-4">
          <v-btn
            block
            color="primary"
            variant="flat"
            size="large"
            class="rounded-lg font-weight-bold"
            prepend-icon="mdi-controller"
            @click="confirmJoin(false)"
          >
            {{ $t("common.join_as_player") }}
          </v-btn>
          <v-btn
            block
            color="secondary"
            variant="tonal"
            size="large"
            class="rounded-lg font-weight-bold"
            prepend-icon="mdi-eye"
            @click="confirmJoin(true)"
          >
            {{ $t("common.join_as_spectator") }}
          </v-btn>
          <v-btn block variant="text" class="mt-2" @click="showJoinDialog = false">
            {{ $t("common.cancel") }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Quick Create Dialog（ルールの設定があるゲーム・乱数を使うゲームだけ。乱数を使うなら作成者も seed を提出できる） -->
    <v-dialog v-model="showCreateDialog" max-width="480" scrollable>
      <v-card class="rounded-xl pa-4">
        <v-card-title class="text-h5 font-weight-bold text-center">
          {{ $t("common.create_new_room") }}
        </v-card-title>
        <v-card-text>
          <TimeControlField v-if="asyncDialog" v-model="asyncTurnDays" class="mt-2" />
          <CreateOptionsForm
            v-model="ruleOptions"
            :game-type="gameType"
            :fields="optionFields"
            :invalid-keys="invalidOptionKeys"
            class="mt-2"
          />
          <v-switch
            v-model="createPrivate"
            :label="$t('rooms.private.label')"
            :hint="$t('rooms.private.hint')"
            persistent-hint
            color="warning"
            density="compact"
            class="mt-2"
            data-testid="create-private-switch"
          />
          <v-text-field
            v-if="usesRng"
            v-model="createSeed"
            :label="$t('common.provably_fair.seed_input_label')"
            :hint="$t('common.provably_fair.seed_input_hint')"
            persistent-hint
            density="compact"
            variant="outlined"
            class="rounded-lg mt-2"
            data-testid="create-seed-input"
          />
        </v-card-text>
        <v-card-actions class="flex-column gap-2 mt-2">
          <v-btn
            block
            color="primary"
            variant="flat"
            size="large"
            class="rounded-lg font-weight-bold"
            prepend-icon="mdi-plus"
            :loading="creating"
            :disabled="invalidOptionKeys.length > 0"
            data-testid="create-confirm"
            @click="confirmCreate"
          >
            {{ $t("common.create") }}
          </v-btn>
          <v-btn block variant="text" @click="showCreateDialog = false">
            {{ $t("common.cancel") }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Custom Match Setup Dialog -->
    <v-dialog v-model="showCustomSetup" max-width="560" persistent scrollable>
      <v-card class="rounded-xl pa-4">
        <v-card-title class="text-h5 font-weight-bold text-center">
          ⚙️ Custom Match Setup
        </v-card-title>
        <v-card-subtitle class="text-center text-medium-emphasis">
          {{ translatedGameName }} — Choose a type for each player slot
        </v-card-subtitle>

        <v-card-text class="mt-4">
          <div class="d-flex align-center justify-space-between mb-4">
            <span class="text-body-1 font-weight-medium">Players ({{ customSlots.length }})</span>
            <div>
              <v-btn
                icon="mdi-minus"
                variant="tonal"
                size="small"
                :disabled="customSlots.length <= customMinPlayers"
                class="mr-1"
                @click="removeSlot"
              />
              <v-btn
                icon="mdi-plus"
                variant="tonal"
                size="small"
                :disabled="customSlots.length >= customMaxPlayers"
                @click="addSlot"
              />
            </div>
          </div>

          <v-row v-for="(slot, idx) in customSlots" :key="idx" class="mb-2" align="center">
            <v-col cols="4" class="py-1">
              <span class="text-body-2 font-weight-medium">
                {{ slotTypeIcon(slot) }} Player {{ idx + 1 }}
              </span>
            </v-col>
            <v-col cols="8" class="py-1">
              <v-select
                v-model="customSlots[idx]"
                :items="slotOptions"
                item-title="label"
                item-value="value"
                density="compact"
                variant="outlined"
                hide-details
                class="rounded-lg"
                data-testid="slot-select"
              />
            </v-col>
          </v-row>

          <div class="d-flex align-center mt-4 text-caption text-medium-emphasis">
            <v-icon icon="mdi-robot" size="16" class="mr-1" />
            <span v-if="onlineBots.length === 0" data-testid="no-online-bots">
              {{ $t("bots.slot_none_online") }}
            </span>
            <span v-else>{{ $t("bots.slot_group") }}: {{ onlineBots.length }}</span>
            <v-spacer />
            <v-btn
              variant="text"
              size="x-small"
              prepend-icon="mdi-cog"
              @click="router.push('/bots')"
            >
              {{ $t("bots.manage_link") }}
            </v-btn>
          </div>

          <TimeControlField v-model="asyncTurnDays" class="mt-6" />

          <CreateOptionsForm
            v-model="ruleOptions"
            :game-type="gameType"
            :fields="optionFields"
            :invalid-keys="invalidOptionKeys"
            class="mt-6"
          />

          <v-switch
            v-model="customPrivate"
            :label="$t('rooms.private.label')"
            :hint="$t('rooms.private.hint')"
            persistent-hint
            color="warning"
            density="compact"
            class="mt-2"
            data-testid="custom-private-switch"
          />
          <v-text-field
            v-if="usesRng"
            v-model="customSeed"
            :label="$t('common.provably_fair.seed_input_label')"
            :hint="$t('common.provably_fair.seed_input_hint')"
            persistent-hint
            density="compact"
            variant="outlined"
            class="rounded-lg mt-4"
            data-testid="custom-seed-input"
          />

          <v-alert
            v-if="createError"
            type="error"
            variant="tonal"
            density="compact"
            class="mt-4"
            data-testid="create-error"
          >
            {{ createError }}
          </v-alert>
        </v-card-text>

        <v-card-actions class="flex-column gap-2 mt-2">
          <v-btn
            block
            color="primary"
            variant="flat"
            size="large"
            class="rounded-lg font-weight-bold"
            prepend-icon="mdi-play"
            :loading="creating"
            :disabled="invalidOptionKeys.length > 0"
            data-testid="custom-start"
            @click="startCustomMatch"
          >
            Start Match
          </v-btn>
          <v-btn block variant="text" class="mt-1" @click="showCustomSetup = false"> Cancel </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-app>
</template>

<script setup lang="ts">
import { ref, onMounted, computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  getGameCatalogEntry,
  invalidCreateOptionKeys,
  prepareCreateOptions,
} from "@/games/registry";
import { createOptionDefaults, filledCreateOptions } from "@/games/createOptions";
import CreateOptionsForm from "@/components/CreateOptionsForm.vue";
import TimeControlField from "@/components/TimeControlField.vue";
import { ASYNC_TURN_DAYS_OPTION } from "@/asyncPlay/timeControl";
import { SocketIoClient } from "../../network/SocketIoClient";
import { isPinShaped, recallRoomPin, rememberRoomPin } from "@/rooms/roomPins";
import GameHelpDialog from "@/components/help/GameHelpDialog.vue";
import { useDisplay } from "vuetify";
import ThemeSwitcher from "@/components/ThemeSwitcher.vue";
import LanguageSwitcher from "@/components/LanguageSwitcher.vue";
import GameIcon from "@/components/GameIcon.vue";
import { useAuthStore } from "@/store/auth";
import { useRoomStore } from "@/store/room";
import { botSlotValue, isBotSlot, useBotStore } from "@/store/bots";
import { API_BASE_URL } from "@/config";

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const roomStore = useRoomStore();
const { smAndDown: mobile } = useDisplay();
const botStore = useBotStore();

const gameType = ref(route.params.gameType as string);

const rooms = computed(() => roomStore.rooms);
const loading = computed(() => roomStore.loading);
const creating = ref(false);
const showHelp = ref(false);
const showJoinDialog = ref(false);
const selectedRoomId = ref<string | null>(null);
// Provably Fair: 参加時に自分が提出する seed（任意。全員分を合成してから使われる）
const joinSeed = ref("");
// プライベートの部屋に入るときの PIN（入力したものはタブの中で覚え、対局画面が join-game に付ける）
const selectedRoomPrivate = ref(false);
const joinPin = ref("");
const joinPinError = ref(false);

// クイック作成（Play with Human / Quick AI Match）用の状態。乱数を使うゲームでは作成前に seed を聞く
const showCreateDialog = ref(false);
const pendingCreateAi = ref<string | undefined>(undefined);
// Provably Fair: 部屋作成時に指定する seed（任意。他の参加者の seed と合成される）
const createSeed = ref("");
// プライベートの部屋にする（サーバーが PIN を作る。対局画面に出るので、入ってほしい人に伝える）
const createPrivate = ref(false);

// カスタムマッチ用の状態
const showCustomSetup = ref(false);
const customSlots = ref<string[]>([]);
// Provably Fair: 部屋作成時に指定する seed（任意。他の参加者の seed と合成される）
const customSeed = ref("");
const customPrivate = ref(false);
const playerTypeOptions = [
  { label: "👤 Human", value: "human" },
  { label: "🎲 Random AI", value: "random" },
  { label: "🤖 Minimax AI", value: "minimax" },
  { label: "🧠 MCTS AI", value: "mcts" },
  { label: "☁️ gRPC External", value: "grpc_bot" },
];
// 登録済みボット（このゲームに対応していてオンラインのもの）は playersConfig に "bot:<id>" として渡す。
// 公開ボットは誰でも、非公開は自分のものだけが /bots?gameType= に載る
const onlineBots = computed(() => botStore.available.filter((b) => b.online));
const slotOptions = computed(() => [
  ...playerTypeOptions,
  ...onlineBots.value.map((b) => ({
    label: `🛰️ ${b.name}${b.mine ? "" : ` (${b.ownerUserId})`}`,
    value: botSlotValue(b.id),
  })),
]);
const createError = ref("");

const gameInfo = computed(() => getGameCatalogEntry(gameType.value));
// 乱数を使わないゲーム（リバーシ等）はシードで展開が変わらないので入力欄を出さない
const usesRng = computed(() => gameInfo.value?.usesRng ?? true);
const customMinPlayers = computed(() => gameInfo.value?.minPlayers ?? 2);
const customMaxPlayers = computed(() => gameInfo.value?.maxPlayers ?? 2);

// ルールの設定（ゲームの createOptions のうち入力欄を持つもの）。クイック作成・カスタムマッチで共通
const optionFields = computed(() => gameInfo.value?.createOptions ?? []);
const ruleOptions = ref<Record<string, unknown>>({});
// サーバーが受け付けない値（範囲外・組み合わせ）。あれば作成ボタンを押せない
const invalidOptionKeys = computed(() =>
  invalidCreateOptionKeys(gameType.value, filledCreateOptions(ruleOptions.value)),
);
const resetRuleOptions = () => {
  ruleOptions.value = createOptionDefaults(optionFields.value);
};
// 非同期対局の 1 手あたりの持ち時間（日）。null はリアルタイム
const asyncTurnDays = ref<number | null>(null);
// クイック作成のダイアログを「非同期対局」から開いたか（持ち時間の欄を出す）
const asyncDialog = ref(false);

/**
 * 部屋作成時に送る options: ルールの設定 + 拡張機能が用意するもの（数独の問題生成など。ui.prepareCreateOptions）
 * + 非同期対局の持ち時間（サーバーがエンジンの turnClock にする）
 */
const buildGameOptions = async (): Promise<Record<string, unknown>> => {
  const options = filledCreateOptions(ruleOptions.value);
  return {
    ...options,
    ...(await prepareCreateOptions(gameType.value, options)),
    ...(asyncTurnDays.value !== null ? { [ASYNC_TURN_DAYS_OPTION]: asyncTurnDays.value } : {}),
  };
};

const slotTypeIcon = (slotType: string) => {
  if (isBotSlot(slotType)) return "🛰️";
  const map: Record<string, string> = {
    human: "👤",
    random: "🎲",
    minimax: "🤖",
    mcts: "🧠",
    grpc_bot: "☁️",
  };
  return map[slotType] || "❓";
};

const openCustomSetup = () => {
  // ゲームの最小プレイヤー数でスロットを初期化 (デフォルトは全て human)
  const min = customMinPlayers.value;
  customSlots.value = Array.from({ length: min }, () => "human");
  createError.value = "";
  customSeed.value = "";
  customPrivate.value = false;
  resetRuleOptions();
  asyncTurnDays.value = null;
  showCustomSetup.value = true;
  // 選べる登録済みボット（オンラインのもの）を取り直す。失敗しても組み込み AI だけで作れる
  botStore.fetchAvailable(gameType.value).catch((err) => {
    console.warn("Failed to fetch bots:", err);
    botStore.available = [];
  });
};

const addSlot = () => {
  if (customSlots.value.length < customMaxPlayers.value) {
    customSlots.value.push("human");
  }
};

const removeSlot = () => {
  if (customSlots.value.length > customMinPlayers.value) {
    customSlots.value.pop();
  }
};

import { useI18n } from "vue-i18n";
const { t } = useI18n();
const translatedGameName = computed(() => t(`games.${gameType.value}.name`));
const translatedGameDescription = computed(() => t(`games.${gameType.value}.description`));

const fetchRooms = () => roomStore.fetchRooms(gameType.value);

onMounted(fetchRooms);

// 作成メニューから: ルールの設定があるゲーム・乱数を使うゲームはダイアログを挟み、どちらも無ければすぐ作る
const requestCreate = (aiType?: string, opts: { private?: boolean } = {}) => {
  resetRuleOptions();
  asyncTurnDays.value = null;
  asyncDialog.value = false;
  createPrivate.value = !!opts.private;
  // プライベートはダイアログで確かめてから作る（設定も乱数も無いゲームでも）
  if (!opts.private && !usesRng.value && optionFields.value.length === 0) {
    createNewRoom(aiType);
    return;
  }
  pendingCreateAi.value = aiType;
  createSeed.value = "";
  showCreateDialog.value = true;
};

// 非同期対局（1 手 N 日）: 持ち時間を選ぶので必ずダイアログを出す。既定は 1 手 1 日
const requestAsyncCreate = () => {
  resetRuleOptions();
  asyncTurnDays.value = 1;
  asyncDialog.value = true;
  pendingCreateAi.value = undefined;
  createSeed.value = "";
  createPrivate.value = false;
  showCreateDialog.value = true;
};

const confirmCreate = async () => {
  await createNewRoom(pendingCreateAi.value, createSeed.value, createPrivate.value);
  showCreateDialog.value = false;
};

// ゲームルーム作成（レガシー互換: addAi で全スロットを同じAIで埋める）
// seed は作成直後の着席（createGame の自動 join）で提出する。参加者と同じく提出 seed として記録・表示される
const createNewRoom = async (aiType?: string, seed?: string, isPrivate = false) => {
  creating.value = true;
  try {
    const gameOptions = await buildGameOptions();

    if (aiType) {
      gameOptions.addAi = aiType;
    }

    const token = authStore.token || "";
    const client = new SocketIoClient(API_BASE_URL, token);
    const id = await client.createGame({
      type: gameType.value.toUpperCase().replace(/-/g, "_"),
      gameOptions,
      ...(seed ? { joinClientSeed: seed } : {}),
      ...(isPrivate ? { private: true } : {}),
    });
    client.disconnect();
    router.push(`/game/${gameType.value}/${id}`);
  } catch (err) {
    console.error("Failed to create room:", err);
  } finally {
    creating.value = false;
  }
};

// カスタムマッチ: playersConfig を渡してゲーム作成
const startCustomMatch = async () => {
  creating.value = true;
  try {
    const gameOptions = await buildGameOptions();
    gameOptions.playersConfig = customSlots.value;
    if (customSeed.value) gameOptions.clientSeed = customSeed.value;

    const token = authStore.token || "";
    const client = new SocketIoClient(API_BASE_URL, token);
    const id = await client.createGame({
      type: gameType.value.toUpperCase().replace(/-/g, "_"),
      gameOptions,
      ...(customPrivate.value ? { private: true } : {}),
    });
    client.disconnect();
    showCustomSetup.value = false;

    // 全員AIなら観戦モードとして遷移
    const hasHuman = customSlots.value.includes("human");
    router.push({
      path: `/game/${gameType.value}/${id}`,
      query: hasHuman ? {} : { spectate: "true" },
    });
  } catch (err) {
    console.error("Failed to create custom match:", err);
    // サーバーが拒否した理由（ボットがオフラインになった等）をダイアログに出す
    createError.value = err instanceof Error ? err.message : String(err);
    // ボットの状態が変わったかもしれないので取り直す
    botStore.fetchAvailable(gameType.value).catch(() => {});
  } finally {
    creating.value = false;
  }
};

const joinRoom = (roomId: string, isPrivate = false) => {
  selectedRoomId.value = roomId;
  selectedRoomPrivate.value = isPrivate;
  joinSeed.value = "";
  joinPin.value = recallRoomPin(roomId) ?? "";
  joinPinError.value = false;
  showJoinDialog.value = true;
};

const confirmJoin = (asSpectator: boolean) => {
  if (!selectedRoomId.value) return;
  if (selectedRoomPrivate.value) {
    if (!isPinShaped(joinPin.value)) {
      joinPinError.value = true;
      return;
    }
    rememberRoomPin(selectedRoomId.value, joinPin.value);
  }
  const query: Record<string, string> = {};
  if (asSpectator) query.spectate = "true";
  if (joinSeed.value) query.seed = joinSeed.value;
  router.push({
    path: `/game/${gameType.value}/${selectedRoomId.value}`,
    query,
  });
  showJoinDialog.value = false;
};

const back = () => {
  router.push("/selection");
};
</script>

<style scoped>
.gap-2 {
  gap: 8px;
}
.gap-4 {
  gap: 16px;
}

/* body is overflow:hidden globally, so the page scrolls inside v-main */
.menu-main {
  height: 100vh;
  height: 100dvh;
  overflow-y: auto;
}

/* Take the full row when the create button can't fit beside it */
.room-heading {
  flex: 1 1 280px;
  min-width: 0;
}

.room-card {
  transition:
    transform 0.3s ease,
    box-shadow 0.3s ease;
  background: rgba(var(--v-theme-on-surface), 0.03) !important;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.05) !important;
}

.room-card:hover {
  transform: translateY(-4px);
  background: rgba(var(--v-theme-on-surface), 0.06) !important;
  border-color: rgba(var(--v-theme-primary), 0.3) !important;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.2);
}

.empty-sheet {
  background: rgba(var(--v-theme-on-surface), 0.02) !important;
  border: 1px dashed rgba(var(--v-theme-on-surface), 0.1) !important;
}
</style>
