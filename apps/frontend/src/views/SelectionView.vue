<template>
  <v-app>
    <!-- Sidebar for Game Categories -->
    <!-- Permanent on desktop; below md it becomes a temporary drawer opened from the app bar -->
    <v-navigation-drawer v-model="drawer" mobile-breakpoint="md" border="none">
      <div
        v-if="mobile"
        class="px-4 pt-4 pb-2 text-body-2 text-medium-emphasis d-flex align-center"
      >
        <v-chip v-if="authStore.isGuest" size="x-small" color="warning" class="mr-2">
          {{ $t("auth.guest_badge") }}
        </v-chip>
        <span>{{ $t("common.logged_in_as", { username: authStore.effectiveDisplayName }) }}</span>
      </div>
      <v-list density="compact" nav>
        <v-list-item
          prepend-icon="mdi-view-dashboard"
          :title="$t('categories.All')"
          :active="selectedCategory === 'All'"
          @click="selectCategory('All')"
        />

        <v-divider class="my-2" />

        <v-list-item
          v-for="cat in categories"
          :key="cat"
          :title="$t('categories.' + cat)"
          prepend-icon="mdi-folder-outline"
          :active="selectedCategory === cat"
          @click="selectCategory(cat)"
        />
      </v-list>

      <template #append>
        <div class="pa-4">
          <v-btn
            v-if="!authStore.isGuest"
            block
            color="primary"
            variant="tonal"
            prepend-icon="mdi-robot"
            class="mb-2"
            @click="router.push('/bots')"
          >
            {{ $t("bots.nav") }}
          </v-btn>
          <v-btn
            v-if="authStore.isGuest"
            block
            color="info"
            variant="tonal"
            prepend-icon="mdi-rename"
            class="mb-2"
            @click="openRenameDialog"
          >
            {{ $t("auth.change_display_name") }}
          </v-btn>
          <v-btn
            v-if="authStore.isAdmin"
            block
            color="secondary"
            variant="tonal"
            prepend-icon="mdi-puzzle"
            class="mb-2"
            data-testid="admin-extensions"
            @click="router.push('/admin/extensions')"
          >
            {{ $t("extensionsAdmin.nav") }}
          </v-btn>
          <v-btn
            v-if="authStore.isAdmin"
            block
            color="secondary"
            variant="tonal"
            prepend-icon="mdi-shield-account"
            class="mb-2"
            data-testid="admin-users"
            @click="router.push('/admin/users')"
          >
            {{ $t("adminUsers.nav") }}
          </v-btn>
          <v-btn
            v-if="authStore.isAdmin"
            block
            color="secondary"
            variant="tonal"
            prepend-icon="mdi-clipboard-text-clock"
            class="mb-2"
            data-testid="admin-audit"
            @click="router.push('/admin/audit')"
          >
            {{ $t("auditLog.nav") }}
          </v-btn>
          <v-btn
            block
            variant="tonal"
            prepend-icon="mdi-cog"
            class="mb-2"
            data-testid="settings"
            @click="router.push('/settings')"
          >
            {{ $t("common.settings") }}
          </v-btn>
          <v-btn block color="error" variant="tonal" prepend-icon="mdi-logout" @click="logout">
            {{ $t("common.logout") }}
          </v-btn>
        </div>
      </template>
    </v-navigation-drawer>

    <!-- Top App Bar -->
    <v-app-bar flat border="none" color="surface">
      <template v-if="mobile" #prepend>
        <v-app-bar-nav-icon @click="drawer = !drawer" />
      </template>
      <v-app-bar-title :class="mobile ? 'text-subtitle-1' : 'text-h5'" class="font-weight-bold">
        <span class="text-primary">Universal</span>
        {{ $t("common.title").split(" ").slice(1).join(" ") || "Game Engine" }}
      </v-app-bar-title>

      <OfflineBadge />
      <ThemeSwitcher :class="{ 'mr-2': !mobile }" />
      <LanguageSwitcher />

      <div v-if="!mobile" class="px-4 text-body-2 text-medium-emphasis d-flex align-center">
        <v-chip v-if="authStore.isGuest" size="x-small" color="warning" class="mr-2">
          {{ $t("auth.guest_badge") }}
        </v-chip>
        <span>{{ $t("common.logged_in_as", { username: authStore.effectiveDisplayName }) }}</span>
        <v-btn
          v-if="authStore.isGuest"
          icon="mdi-pencil"
          variant="text"
          size="x-small"
          class="ml-1"
          @click="openRenameDialog"
        />
      </div>
    </v-app-bar>

    <!-- Main Content -->
    <v-main class="menu-main">
      <v-container class="pa-3 pa-sm-6" fluid>
        <!-- Active Games Section -->
        <div v-if="joinedRooms.length > 0" class="mb-10">
          <div class="d-flex align-center mb-4">
            <v-icon icon="mdi-controller-classic" color="primary" class="mr-2" />
            <h2 class="text-h5 font-weight-bold">
              {{ $t("common.active_games") }}
            </h2>
            <v-btn
              icon="mdi-refresh"
              variant="text"
              size="small"
              class="ml-2"
              @click="fetchJoinedRooms"
            />
            <v-spacer />
            <!-- 非同期対局の手番を OS の通知で受け取る（許可はボタンを押したときだけ求める） -->
            <v-btn
              v-if="hasAsyncRooms && notificationPermission !== 'unsupported'"
              :disabled="notificationPermission !== 'default'"
              variant="text"
              size="small"
              :prepend-icon="
                notificationPermission === 'granted' ? 'mdi-bell-check' : 'mdi-bell-outline'
              "
              data-testid="enable-turn-notifications"
              @click="requestNotificationPermission"
            >
              {{ notificationLabel }}
            </v-btn>
          </div>
          <v-row>
            <v-col v-for="room in joinedRooms" :key="room.id" cols="12" sm="6" md="4" lg="3">
              <v-card class="active-game-card rounded-xl pa-4" variant="outlined">
                <div class="d-flex align-center mb-3">
                  <div class="text-h4 mr-3">
                    <GameIcon :type="room.type" />
                  </div>
                  <div>
                    <div class="text-subtitle-1 font-weight-bold">
                      {{ $t("games." + room.type.toLowerCase() + ".name") }}
                    </div>
                    <div class="text-caption text-medium-emphasis">
                      ID: {{ room.id.slice(0, 8) }}
                    </div>
                  </div>
                </div>
                <div v-if="room.async || room.isMyTurn" class="d-flex flex-wrap gap-2 mb-3">
                  <v-chip
                    v-if="room.isMyTurn"
                    color="primary"
                    size="small"
                    variant="flat"
                    prepend-icon="mdi-hand-pointing-right"
                    data-testid="my-turn-chip"
                  >
                    {{ $t("common.async_play.your_turn") }}
                  </v-chip>
                  <v-chip
                    v-if="room.async"
                    size="small"
                    variant="tonal"
                    prepend-icon="mdi-calendar-clock"
                  >
                    {{ $t("common.async_play.badge") }}
                  </v-chip>
                  <v-chip
                    v-if="room.async && room.deadline !== undefined"
                    size="small"
                    variant="tonal"
                    prepend-icon="mdi-timer-sand"
                  >
                    {{ formatRemaining(remainingUntil(room.deadline, now), t) }}
                  </v-chip>
                </div>
                <div class="d-flex gap-2">
                  <v-btn
                    color="primary"
                    variant="flat"
                    size="small"
                    class="rounded-lg flex-grow-1"
                    @click="onGameSelected(room.type.toLowerCase(), room.id)"
                  >
                    {{ $t("common.join_match") }}
                  </v-btn>
                  <v-btn
                    color="error"
                    variant="tonal"
                    size="small"
                    icon="mdi-exit-run"
                    class="rounded-lg"
                    :loading="leavingId === room.id"
                    @click="leaveRoom(room.id)"
                  />
                </div>
              </v-card>
            </v-col>
          </v-row>
          <v-divider class="mt-8" />
        </div>

        <div class="mb-6">
          <h2 class="text-h5 text-sm-h4 font-weight-bold mb-2">
            {{ $t("categories." + selectedCategory) }}
          </h2>
          <p class="text-body-1 text-medium-emphasis">
            {{ $t("common.select_game_desc") }}
          </p>
        </div>

        <v-row>
          <v-col v-for="game in filteredGames" :key="game.type" cols="6" md="4" lg="3">
            <v-hover v-slot="{ isHovering, props }">
              <v-card
                v-bind="props"
                :elevation="isHovering ? 12 : 2"
                :class="{ 'on-hover': isHovering, 'has-background': !!game.background }"
                class="rounded-xl overflow-hidden game-card h-100"
                @click="onGameSelected(game.type)"
              >
                <GameCardBackground v-if="game.background" :image="game.background" />
                <div
                  class="pa-3 pa-sm-6 d-flex flex-column align-center text-center fill-height game-card-body"
                >
                  <div class="text-h3 text-sm-h1 mb-2 mb-sm-4">
                    <GameIcon :type="game.type" />
                  </div>
                  <v-card-title
                    class="text-subtitle-1 text-sm-h5 font-weight-bold pa-0 mb-1 mb-sm-2 game-title"
                  >
                    {{ $t("games." + game.type + ".name") }}
                  </v-card-title>
                  <v-card-text
                    :class="game.background ? 'game-desc-on-image' : 'text-medium-emphasis'"
                    class="text-body-2 pa-0 game-desc"
                  >
                    {{ $t("games." + game.type + ".description") }}
                  </v-card-text>
                </div>
              </v-card>
            </v-hover>
          </v-col>
        </v-row>
      </v-container>
    </v-main>

    <!-- 表示名変更ダイアログ（ゲスト用） -->
    <v-dialog v-model="renameDialog" max-width="400">
      <v-card class="pa-4 rounded-xl">
        <v-card-title class="text-h6 font-weight-bold">
          {{ $t("auth.change_display_name") }}
        </v-card-title>
        <v-card-text>
          <v-text-field
            v-model="newDisplayName"
            :label="$t('auth.display_name')"
            variant="outlined"
            maxlength="20"
            :hint="$t('auth.display_name_hint')"
            persistent-hint
            autofocus
            @keyup.enter="saveDisplayName"
          />
          <v-alert v-if="renameError" type="error" variant="tonal" density="compact" class="mt-3">
            {{ renameError }}
          </v-alert>
        </v-card-text>
        <v-card-actions class="justify-end">
          <v-btn variant="text" @click="renameDialog = false">{{ $t("common.cancel") }}</v-btn>
          <v-btn color="primary" :loading="renaming" @click="saveDisplayName">
            {{ $t("common.save") }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-app>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { getGameCatalog } from "@/games/registry";
import { refreshRemoteExtensions } from "@/extensionBundles/remoteExtensions";
import { useDisplay } from "vuetify";
import ThemeSwitcher from "@/components/ThemeSwitcher.vue";
import OfflineBadge from "@/components/OfflineBadge.vue";
import LanguageSwitcher from "@/components/LanguageSwitcher.vue";
import GameIcon from "@/components/GameIcon.vue";
import GameCardBackground from "@/components/GameCardBackground.vue";

import { AuthError, useAuthStore } from "@/store/auth";
import { API_BASE_URL } from "@/config";
import type { RoomSummary } from "@/store/room";
import { formatRemaining, remainingUntil } from "@/asyncPlay/timeControl";
import {
  notificationPermission,
  onTurnNotice,
  requestNotificationPermission,
} from "@/asyncPlay/useTurnNotifications";

const router = useRouter();
const authStore = useAuthStore();
const { t } = useI18n();
const { smAndDown: mobile } = useDisplay();

const renameDialog = ref(false);
const newDisplayName = ref("");
const renameError = ref("");
const renaming = ref(false);

const openRenameDialog = () => {
  newDisplayName.value = authStore.displayName || "";
  renameError.value = "";
  renameDialog.value = true;
};

const saveDisplayName = async () => {
  const name = newDisplayName.value.trim();
  if (!name) return;
  renaming.value = true;
  renameError.value = "";
  try {
    await authStore.updateDisplayName(name);
    renameDialog.value = false;
  } catch (err) {
    if (err instanceof AuthError) {
      renameError.value = t(`auth.errors.${err.code}`);
    } else {
      renameError.value = t("auth.errors.UNKNOWN");
    }
  } finally {
    renaming.value = false;
  }
};

// null lets v-navigation-drawer decide: open on desktop, closed below the breakpoint
const drawer = ref<boolean | null>(null);
const selectedCategory = ref("All");

const selectCategory = (cat: string) => {
  selectedCategory.value = cat;
  if (mobile.value) drawer.value = false;
};
const joinedRooms = ref<RoomSummary[]>([]);
const hasAsyncRooms = computed(() => joinedRooms.value.some((r) => r.async));
// 一覧を開いた時刻（締切の残りの表示用。日・時間単位なので開き直すまで更新しない）
const now = ref(Date.now());
const notificationLabel = computed(() => {
  if (notificationPermission.value === "granted")
    return t("common.async_play.notifications_enabled");
  if (notificationPermission.value === "denied") return t("common.async_play.notifications_denied");
  return t("common.async_play.enable_notifications");
});
const leavingId = ref<string | null>(null);

const categories = computed(() => {
  const cats = new Set(getGameCatalog().map((g) => g.category));
  return Array.from(cats).sort();
});

const filteredGames = computed(() => {
  const catalog = getGameCatalog();
  if (selectedCategory.value === "All") return catalog;
  return catalog.filter((g) => g.category === selectedCategory.value);
});

const fetchJoinedRooms = async () => {
  try {
    const token = authStore.token;
    const res = await fetch(`${API_BASE_URL}/rooms/my`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    joinedRooms.value = data.rooms || [];
    now.value = Date.now();
  } catch (err) {
    console.error("Failed to fetch joined rooms:", err);
  }
};

// 手番が回ってきた・終局した通知が届いたら一覧を取り直す
const offTurnNotice = onTurnNotice(() => void fetchJoinedRooms());
onUnmounted(offTurnNotice);

onMounted(() => {
  void fetchJoinedRooms();
  // 管理者なら拡張機能の管理画面への導線を出す
  void authStore.fetchProfile();
  // 別のタブ・別の管理者がインストール・無効化した拡張機能に追いつく
  void refreshRemoteExtensions();
});

const onGameSelected = (type: string, roomId?: string) => {
  if (roomId) {
    router.push(`/game/${type}/${roomId}`);
  } else {
    router.push(`/rooms/${type}`);
  }
};

const leaveRoom = async (roomId: string) => {
  if (leavingId.value) return;
  leavingId.value = roomId;
  try {
    const token = authStore.token;
    const res = await fetch(`${API_BASE_URL}/game/${roomId}/leave`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      await fetchJoinedRooms();
    }
  } catch (err) {
    console.error("Failed to leave room:", err);
  } finally {
    leavingId.value = null;
  }
};

const logout = () => {
  authStore.logout();
  router.push("/login");
};
</script>

<style scoped>
/* body is overflow:hidden globally, so the menu scrolls inside v-main.
   dvh keeps the bottom reachable under mobile browser toolbars. */
.menu-main {
  height: 100vh;
  height: 100dvh;
  overflow-y: auto;
}

.game-card {
  transition:
    transform 0.3s ease,
    box-shadow 0.3s ease;
  cursor: pointer;
  background: rgba(var(--v-theme-on-surface), 0.03);
  border: 1px solid rgba(var(--v-theme-on-surface), 0.05);
}

.game-card.on-hover {
  transform: translateY(-8px);
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(var(--v-theme-primary), 0.5);
}

/* 背景画像のあるカード: 画像の上に文字を重ねる（画像が読めないときも読めるよう暗い地にする） */
.game-card.has-background {
  position: relative;
  background: #1f2430;
  color: #fff;
}

.game-card.has-background.on-hover :deep(.game-card-bg img) {
  transform: scale(1.05);
}

.game-card-body {
  position: relative;
  z-index: 1;
}

.game-desc-on-image {
  color: rgba(255, 255, 255, 0.85);
}

.game-title {
  white-space: normal;
  word-break: break-word;
  line-height: 1.3;
}

@media (max-width: 599.98px) {
  .game-desc {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: 0.75rem !important;
  }
}

.text-primary {
  color: rgb(var(--v-theme-primary)) !important;
}
</style>
