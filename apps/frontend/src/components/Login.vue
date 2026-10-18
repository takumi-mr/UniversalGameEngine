<template>
  <v-app>
    <v-main class="bg-grey-darken-4 d-flex align-center justify-center">
      <v-container>
        <v-row justify="center">
          <v-col cols="12" sm="8" md="6" lg="4">
            <v-card class="rounded-xl pa-5 pa-sm-8 elevation-24 bg-surface" border="none">
              <div class="d-flex justify-end mb-4">
                <v-menu>
                  <template #activator="{ props }">
                    <v-btn
                      v-bind="props"
                      variant="text"
                      density="compact"
                      prepend-icon="mdi-translate"
                    >
                      {{ $i18n.locale === "ja" ? "日本語" : "English" }}
                    </v-btn>
                  </template>
                  <v-list>
                    <v-list-item @click="$i18n.locale = 'en'">
                      <v-list-item-title>English</v-list-item-title>
                    </v-list-item>
                    <v-list-item @click="$i18n.locale = 'ja'">
                      <v-list-item-title>日本語</v-list-item-title>
                    </v-list-item>
                  </v-list>
                </v-menu>
              </div>

              <div class="text-center mb-6">
                <div class="text-h2 mb-4">🎮</div>
                <h1 class="text-h4 font-weight-bold mb-2">
                  {{ $t("common.title") }}
                </h1>
                <p class="text-body-1 text-medium-emphasis">
                  {{ $t("common.login_desc") }}
                </p>
              </div>

              <v-alert
                v-if="IS_OFFLINE"
                type="info"
                variant="tonal"
                density="compact"
                class="mb-4"
                data-testid="offline-notice"
              >
                {{ $t("auth.offline_notice") }}
              </v-alert>

              <v-tabs v-model="mode" grow color="primary" class="mb-6" :disabled="loading">
                <v-tab value="login" data-testid="tab-login">{{ $t("auth.login_tab") }}</v-tab>
                <v-tab value="register" data-testid="tab-register">
                  {{ $t("auth.register_tab") }}
                </v-tab>
                <v-tab value="guest" data-testid="tab-guest">{{ $t("auth.guest_tab") }}</v-tab>
              </v-tabs>

              <!-- ゲストログインフォーム -->
              <v-form v-if="mode === 'guest'" @submit.prevent="submitGuest">
                <p class="text-body-2 text-medium-emphasis mb-4">
                  {{ $t("auth.guest_notice") }}
                </p>

                <v-text-field
                  v-model="guestDisplayName"
                  :label="$t('auth.display_name')"
                  placeholder="e.g. MasterGamer"
                  variant="outlined"
                  :disabled="loading"
                  :hint="$t('auth.display_name_hint')"
                  persistent-hint
                  prepend-inner-icon="mdi-account"
                  class="mb-4"
                  color="primary"
                  data-testid="guest-display-name"
                  maxlength="20"
                />

                <v-btn
                  block
                  size="x-large"
                  color="primary"
                  type="submit"
                  :loading="loading"
                  class="font-weight-bold rounded-lg"
                  data-testid="submit-guest"
                >
                  {{ $t("auth.guest_button") }}
                </v-btn>
              </v-form>

              <!-- 通常ログイン / アカウント作成フォーム -->
              <v-form v-else @submit.prevent="submit">
                <v-text-field
                  v-model="username"
                  :label="$t('common.username')"
                  placeholder="e.g. MasterGamer"
                  variant="outlined"
                  required
                  :disabled="loading"
                  :hint="isRegister ? $t('auth.username_hint') : undefined"
                  :persistent-hint="isRegister"
                  autocomplete="username"
                  prepend-inner-icon="mdi-account"
                  class="mb-4"
                  color="primary"
                  data-testid="username"
                />

                <v-text-field
                  v-model="password"
                  :label="$t('auth.password')"
                  :type="showPassword ? 'text' : 'password'"
                  variant="outlined"
                  required
                  :disabled="loading"
                  :hint="isRegister ? $t('auth.password_hint') : undefined"
                  :persistent-hint="isRegister"
                  :autocomplete="isRegister ? 'new-password' : 'current-password'"
                  prepend-inner-icon="mdi-lock"
                  :append-inner-icon="showPassword ? 'mdi-eye-off' : 'mdi-eye'"
                  class="mb-4"
                  color="primary"
                  data-testid="password"
                  @click:append-inner="showPassword = !showPassword"
                />

                <v-text-field
                  v-if="isRegister"
                  v-model="passwordConfirm"
                  :label="$t('auth.password_confirm')"
                  :type="showPassword ? 'text' : 'password'"
                  variant="outlined"
                  required
                  :disabled="loading"
                  autocomplete="new-password"
                  prepend-inner-icon="mdi-lock-check"
                  class="mb-4"
                  color="primary"
                  data-testid="password-confirm"
                />

                <v-btn
                  block
                  size="x-large"
                  color="primary"
                  type="submit"
                  :loading="loading"
                  :disabled="!canSubmit"
                  class="font-weight-bold rounded-lg"
                  data-testid="submit"
                >
                  {{ isRegister ? $t("auth.register_button") : $t("auth.login_button") }}
                </v-btn>
              </v-form>

              <v-alert
                v-if="error"
                type="error"
                variant="tonal"
                class="mt-6 rounded-lg"
                density="compact"
                data-testid="error"
              >
                {{ error }}
              </v-alert>
            </v-card>
          </v-col>
        </v-row>
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { AuthError, useAuthStore } from "@/store/auth";
import { IS_OFFLINE } from "@/config";

const router = useRouter();
const authStore = useAuthStore();
const { t } = useI18n();

// オフラインモード（デスクトップ版の手元のサーバー）はアカウントを保存しない（閉じると消える）ので、ゲストで始める
const mode = ref<"login" | "register" | "guest">(IS_OFFLINE ? "guest" : "login");
const username = ref("");
const password = ref("");
const passwordConfirm = ref("");
const guestDisplayName = ref("");
const showPassword = ref(false);
const loading = ref(false);
const error = ref("");

const isRegister = computed(() => mode.value === "register");
const canSubmit = computed(
  () =>
    username.value.trim().length > 0 &&
    password.value.length > 0 &&
    (!isRegister.value || passwordConfirm.value.length > 0),
);

// タブを切り替えたら前のモードのエラーと確認欄は消す（入力中のユーザー名・パスワードは残す）
watch(mode, () => {
  error.value = "";
  passwordConfirm.value = "";
});

/** バックエンドのエラーコードを翻訳する。未知のコードはサーバーの文言か汎用メッセージ */
const describeError = (err: unknown): string => {
  if (err instanceof AuthError) {
    const key = `auth.errors.${err.code}`;
    return err.code === "UNKNOWN" && err.message !== err.code ? err.message : t(key);
  }
  return t("auth.errors.UNKNOWN");
};

const submit = async () => {
  if (!canSubmit.value) return;
  error.value = "";

  const name = username.value.trim();
  if (isRegister.value && password.value !== passwordConfirm.value) {
    error.value = t("auth.errors.PASSWORD_MISMATCH");
    return;
  }

  loading.value = true;
  try {
    if (isRegister.value) await authStore.register(name, password.value);
    else await authStore.login(name, password.value);
    router.push("/selection");
  } catch (err) {
    error.value = describeError(err);
  } finally {
    loading.value = false;
  }
};

const submitGuest = async () => {
  error.value = "";
  loading.value = true;
  try {
    await authStore.loginAsGuest(guestDisplayName.value.trim() || undefined);
    router.push("/selection");
  } catch (err) {
    error.value = describeError(err);
  } finally {
    loading.value = false;
  }
};
</script>

<style scoped>
.v-btn {
  text-transform: none;
  letter-spacing: normal;
}
</style>
