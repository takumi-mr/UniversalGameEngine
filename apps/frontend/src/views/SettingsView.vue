<template>
  <v-app>
    <v-app-bar flat border="none" color="surface">
      <v-btn icon="mdi-arrow-left" variant="text" data-testid="back" @click="back" />
      <v-app-bar-title :class="mobile ? 'text-h6' : 'text-h5'" class="font-weight-bold">
        <v-icon icon="mdi-cog" color="primary" class="mr-2" />
        {{ $t("settings.title") }}
      </v-app-bar-title>
    </v-app-bar>

    <v-main style="height: 100vh; height: 100dvh; overflow-y: auto">
      <v-container class="pa-3 pa-sm-6" style="max-width: 760px">
        <!-- アカウント -->
        <h2 class="text-h6 font-weight-bold mb-2">{{ $t("settings.account") }}</h2>
        <v-card class="rounded-xl pa-4 mb-6" border="none" data-testid="account">
          <div class="d-flex align-center flex-wrap ga-2 mb-1">
            <v-icon icon="mdi-account-circle" size="large" />
            <span class="text-h6" data-testid="account-name">
              {{ authStore.effectiveDisplayName }}
            </span>
            <v-chip v-if="authStore.isGuest" size="small" color="warning">
              {{ $t("auth.guest_badge") }}
            </v-chip>
            <v-chip v-if="authStore.isAdmin" size="small" color="secondary">
              {{ $t("settings.admin_badge") }}
            </v-chip>
          </div>
          <div class="text-body-2 text-medium-emphasis">
            <template v-if="!authStore.isGuest">
              {{ $t("settings.username") }}: {{ authStore.username }}
              <template v-if="createdAtLabel">
                ・ {{ $t("settings.created_at") }}: {{ createdAtLabel }}
              </template>
            </template>
            <template v-else>{{ $t("settings.guest_desc") }}</template>
          </div>

          <!-- ゲスト: 表示名の変更 -->
          <form
            v-if="authStore.isGuest"
            class="mt-4"
            data-testid="display-name-form"
            @submit.prevent="saveDisplayName"
          >
            <div class="d-flex align-start flex-wrap ga-3">
              <v-text-field
                v-model="displayName"
                :label="$t('settings.display_name')"
                :hint="$t('auth.display_name_hint')"
                maxlength="20"
                density="comfortable"
                class="flex-grow-1"
                style="min-width: 200px"
                data-testid="display-name"
              />
              <v-btn
                type="submit"
                color="primary"
                variant="flat"
                class="rounded-lg mt-1"
                :loading="savingName"
                :disabled="!displayName.trim() || displayName.trim() === authStore.displayName"
                data-testid="save-display-name"
              >
                {{ $t("common.save") }}
              </v-btn>
            </div>
          </form>

          <!-- 登録ユーザー: パスワードの変更 -->
          <v-expansion-panels v-else class="mt-4" variant="accordion">
            <v-expansion-panel :title="$t('settings.change_password')" data-testid="password-panel">
              <v-expansion-panel-text>
                <form data-testid="password-form" @submit.prevent="savePassword">
                  <v-text-field
                    v-model="currentPassword"
                    type="password"
                    :label="$t('settings.current_password')"
                    autocomplete="current-password"
                    density="comfortable"
                    data-testid="current-password"
                  />
                  <v-text-field
                    v-model="newPassword"
                    type="password"
                    :label="$t('settings.new_password')"
                    :hint="$t('auth.password_hint')"
                    autocomplete="new-password"
                    density="comfortable"
                    data-testid="new-password"
                  />
                  <v-text-field
                    v-model="newPasswordConfirm"
                    type="password"
                    :label="$t('auth.password_confirm')"
                    autocomplete="new-password"
                    density="comfortable"
                    data-testid="new-password-confirm"
                  />
                  <v-btn
                    type="submit"
                    color="primary"
                    variant="flat"
                    class="rounded-lg"
                    :loading="savingPassword"
                    :disabled="!currentPassword || !newPassword || !newPasswordConfirm"
                    data-testid="save-password"
                  >
                    {{ $t("settings.change_password") }}
                  </v-btn>
                </form>
              </v-expansion-panel-text>
            </v-expansion-panel>
          </v-expansion-panels>

          <v-alert
            v-if="accountNotice"
            type="success"
            variant="tonal"
            class="mt-4"
            closable
            data-testid="account-notice"
            @click:close="accountNotice = ''"
          >
            {{ accountNotice }}
          </v-alert>
          <v-alert
            v-if="accountError"
            type="error"
            variant="tonal"
            class="mt-4"
            data-testid="account-error"
          >
            {{ accountError }}
          </v-alert>

          <v-btn
            color="error"
            variant="tonal"
            prepend-icon="mdi-logout"
            class="mt-4 rounded-lg"
            data-testid="logout"
            @click="logout"
          >
            {{ $t("common.logout") }}
          </v-btn>
        </v-card>

        <!-- 表示 -->
        <h2 class="text-h6 font-weight-bold mb-2">{{ $t("settings.appearance") }}</h2>
        <v-card class="rounded-xl pa-4 mb-6" border="none">
          <v-select
            :model-value="uiStore.theme"
            :items="themeItems"
            :label="$t('settings.theme')"
            prepend-icon="mdi-palette"
            density="comfortable"
            class="mb-2"
            data-testid="theme"
            @update:model-value="setTheme"
          />
          <v-select
            :model-value="uiStore.locale"
            :items="localeItems"
            :label="$t('settings.language')"
            prepend-icon="mdi-translate"
            density="comfortable"
            hide-details
            data-testid="language"
            @update:model-value="setLocale"
          />
        </v-card>

        <!-- サウンド -->
        <h2 class="text-h6 font-weight-bold mb-2">{{ $t("settings.sound") }}</h2>
        <v-card class="rounded-xl pa-4 mb-6" border="none">
          <SoundSettings />
        </v-card>

        <!-- 通知（非同期対局の手番） -->
        <h2 class="text-h6 font-weight-bold mb-2">{{ $t("settings.notifications") }}</h2>
        <v-card class="rounded-xl pa-4 mb-6" border="none">
          <div class="text-body-2 text-medium-emphasis mb-3">
            {{ $t("settings.notifications_desc") }}
          </div>
          <div
            v-if="notificationPermission === 'unsupported'"
            class="text-body-2"
            data-testid="notifications-unsupported"
          >
            {{ $t("settings.notifications_unsupported") }}
          </div>
          <!-- 許可済み・拒否済みはボタンにせず状態だけ出す（長い文言がボタンからはみ出さないように） -->
          <div
            v-else-if="notificationPermission !== 'default'"
            class="d-flex align-start ga-2 text-body-2"
            data-testid="notifications-status"
          >
            <v-icon
              :icon="
                notificationPermission === 'granted' ? 'mdi-bell-check' : 'mdi-bell-off-outline'
              "
              :color="notificationPermission === 'granted' ? 'success' : undefined"
              size="small"
            />
            <span>{{ notificationLabel }}</span>
          </div>
          <v-btn
            v-else
            variant="tonal"
            class="rounded-lg"
            prepend-icon="mdi-bell-outline"
            data-testid="enable-notifications"
            @click="requestNotificationPermission"
          >
            {{ notificationLabel }}
          </v-btn>
        </v-card>

        <!-- 開発者 -->
        <h2 class="text-h6 font-weight-bold mb-2">{{ $t("settings.developer") }}</h2>
        <v-card class="rounded-xl pa-4" border="none">
          <v-switch
            :model-value="uiStore.devMode"
            :label="$t('settings.dev_mode')"
            color="primary"
            inset
            hide-details
            data-testid="dev-mode"
            @update:model-value="(v) => uiStore.setDevMode(!!v)"
          />
          <div class="text-body-2 text-medium-emphasis">
            {{ $t("settings.dev_mode_desc") }}
          </div>
        </v-card>
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useDisplay, useTheme } from "vuetify";
import SoundSettings from "@/components/SoundSettings.vue";
import { THEMES, useUIStore } from "@/store/ui";
import { AuthError, useAuthStore } from "@/store/auth";
import {
  notificationPermission,
  requestNotificationPermission,
} from "@/asyncPlay/useTurnNotifications";

const router = useRouter();
const { t, locale } = useI18n();
const theme = useTheme();
const { smAndDown: mobile } = useDisplay();
const uiStore = useUIStore();
const authStore = useAuthStore();

// --- アカウント ---
const displayName = ref(authStore.displayName ?? "");
const savingName = ref(false);
const currentPassword = ref("");
const newPassword = ref("");
const newPasswordConfirm = ref("");
const savingPassword = ref(false);
const accountNotice = ref("");
const accountError = ref("");

const createdAtLabel = computed(() =>
  authStore.createdAt ? new Date(authStore.createdAt).toLocaleDateString(locale.value) : "",
);

const errorText = (err: unknown) =>
  t(`auth.errors.${err instanceof AuthError ? err.code : "UNKNOWN"}`);

const saveDisplayName = async () => {
  accountNotice.value = "";
  accountError.value = "";
  savingName.value = true;
  try {
    await authStore.updateDisplayName(displayName.value.trim());
    displayName.value = authStore.displayName ?? "";
    accountNotice.value = t("settings.display_name_changed");
  } catch (err) {
    accountError.value = errorText(err);
  } finally {
    savingName.value = false;
  }
};

const savePassword = async () => {
  accountNotice.value = "";
  accountError.value = "";
  if (newPassword.value !== newPasswordConfirm.value) {
    accountError.value = t("auth.errors.PASSWORD_MISMATCH");
    return;
  }
  savingPassword.value = true;
  try {
    await authStore.changePassword(currentPassword.value, newPassword.value);
    currentPassword.value = "";
    newPassword.value = "";
    newPasswordConfirm.value = "";
    accountNotice.value = t("settings.password_changed");
  } catch (err) {
    accountError.value = errorText(err);
  } finally {
    savingPassword.value = false;
  }
};

const logout = () => {
  authStore.logout();
  void router.push("/login");
};

// --- 表示 ---
const themeItems = THEMES.map((th) => ({ title: th.name, value: th.id }));
const localeItems = [
  { title: "日本語", value: "ja" },
  { title: "English", value: "en" },
];

const setTheme = (id: string) => {
  uiStore.setTheme(id);
  theme.global.name.value = id;
};

const setLocale = (lang: string) => {
  uiStore.setLocale(lang);
  locale.value = lang;
};

// --- 通知 ---
const notificationLabel = computed(() => {
  if (notificationPermission.value === "granted")
    return t("common.async_play.notifications_enabled");
  if (notificationPermission.value === "denied") return t("common.async_play.notifications_denied");
  return t("common.async_play.enable_notifications");
});

const back = () => router.push("/selection");

onMounted(() => {
  // 登録日・管理者かを最新にする（失敗しても画面は出す）
  void authStore.fetchProfile();
});
</script>
