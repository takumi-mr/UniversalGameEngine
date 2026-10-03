<template>
  <v-app>
    <v-app-bar flat border="none" color="surface">
      <v-btn icon="mdi-arrow-left" variant="text" data-testid="back" @click="back" />
      <v-app-bar-title :class="mobile ? 'text-h6' : 'text-h5'" class="font-weight-bold">
        <v-icon icon="mdi-shield-account" color="primary" class="mr-2" />
        {{ $t("adminUsers.title") }}
      </v-app-bar-title>
      <div v-if="!mobile" class="px-4 text-body-2 text-medium-emphasis">
        {{ $t("common.logged_in_as", { username: authStore.username }) }}
      </div>
    </v-app-bar>

    <v-main style="height: 100vh; height: 100dvh; overflow-y: auto">
      <v-container class="pa-3 pa-sm-6" style="max-width: 760px">
        <v-alert
          v-if="checked && !authStore.isAdmin"
          type="warning"
          variant="tonal"
          data-testid="not-admin"
        >
          {{ $t("adminUsers.not_admin") }}
        </v-alert>

        <template v-else-if="authStore.isAdmin">
          <p class="text-body-1 text-medium-emphasis mb-6">
            {{ $t("adminUsers.description") }}
          </p>

          <!-- 任命 -->
          <v-card class="rounded-xl pa-4 mb-6" border="none">
            <form class="d-flex flex-wrap align-center ga-3" @submit.prevent="grant">
              <v-text-field
                v-model="username"
                :label="$t('adminUsers.username_label')"
                prepend-icon="mdi-account-plus"
                density="comfortable"
                hide-details
                autocomplete="off"
                class="flex-grow-1"
                style="min-width: 200px"
                data-testid="username"
              />
              <v-btn
                type="submit"
                color="primary"
                variant="flat"
                class="rounded-lg"
                :loading="granting"
                :disabled="!username.trim()"
                data-testid="grant"
              >
                {{ $t("adminUsers.grant") }}
              </v-btn>
            </form>
          </v-card>

          <v-alert
            v-if="notice"
            type="success"
            variant="tonal"
            class="mb-4"
            closable
            data-testid="notice"
            @click:close="notice = null"
          >
            {{ notice }}
          </v-alert>
          <v-alert v-if="error" type="error" variant="tonal" class="mb-4" data-testid="error">
            {{ error }}
          </v-alert>

          <!-- 一覧 -->
          <div class="d-flex align-center mb-2">
            <h2 class="text-h5 font-weight-bold">{{ $t("adminUsers.list") }}</h2>
            <v-spacer />
            <v-btn
              icon="mdi-refresh"
              variant="text"
              size="small"
              :loading="store.loading"
              @click="reload"
            />
          </div>

          <v-card class="rounded-xl" border="none">
            <v-list lines="two" bg-color="transparent">
              <v-list-item
                v-for="admin in store.admins"
                :key="admin.username"
                :data-testid="`admin-${admin.username}`"
              >
                <v-list-item-title class="font-weight-bold">
                  {{ admin.username }}
                  <v-chip
                    v-if="isMe(admin.username)"
                    size="x-small"
                    color="primary"
                    variant="tonal"
                    class="ml-1"
                  >
                    {{ $t("adminUsers.you") }}
                  </v-chip>
                </v-list-item-title>
                <v-list-item-subtitle>
                  <template v-if="admin.source === 'env'">
                    {{ $t("adminUsers.source_env") }}
                    <span v-if="!admin.registered">· {{ $t("adminUsers.unregistered") }}</span>
                  </template>
                  <template v-else>
                    {{
                      $t("adminUsers.granted_by", {
                        user: admin.grantedBy,
                        date: formatDate(admin.grantedAt),
                      })
                    }}
                  </template>
                </v-list-item-subtitle>
                <template #append>
                  <v-btn
                    v-if="admin.source === 'granted' && !isMe(admin.username)"
                    color="error"
                    variant="text"
                    size="small"
                    :data-testid="`revoke-${admin.username}`"
                    @click="confirmTarget = admin.username"
                  >
                    {{ $t("adminUsers.revoke") }}
                  </v-btn>
                </template>
              </v-list-item>
            </v-list>
          </v-card>
          <p class="text-caption text-medium-emphasis mt-4">
            {{ $t("adminUsers.note") }}
          </p>
        </template>
      </v-container>
    </v-main>

    <v-dialog :model-value="confirmTarget !== null" max-width="420" @update:model-value="close">
      <v-card class="rounded-xl pa-2">
        <v-card-text class="text-body-1">
          {{ $t("adminUsers.revoke_confirm", { user: confirmTarget }) }}
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="close">{{ $t("adminUsers.cancel") }}</v-btn>
          <v-btn
            color="error"
            variant="flat"
            :loading="revoking"
            data-testid="confirm-revoke"
            @click="revoke"
          >
            {{ $t("adminUsers.revoke") }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-app>
</template>

<script setup lang="ts">
// 管理者向け: 他のユーザーを管理者に任命・解除する。サーバーの ADMIN_USERS の管理者はここでは外せない。
// 権限の判定はサーバーが API ごとに行うので、ここでの isAdmin は画面の出し分けにだけ使う。
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useDisplay } from "vuetify";
import { useAuthStore } from "@/store/auth";
import { AdminApiError, useAdminsStore } from "@/store/admins";

const router = useRouter();
const { t, te, locale } = useI18n();
const { mobile } = useDisplay();
const authStore = useAuthStore();
const store = useAdminsStore();

const checked = ref(false);
const username = ref("");
const granting = ref(false);
const revoking = ref(false);
const confirmTarget = ref<string | null>(null);
const notice = ref<string | null>(null);
const error = ref<string | null>(null);

const back = () => router.push("/selection");
const isMe = (name: string) => name.toLowerCase() === (authStore.username ?? "").toLowerCase();
const close = () => {
  if (!revoking.value) confirmTarget.value = null;
};

const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(locale.value === "ja" ? "ja-JP" : "en-US") : "";

function showError(err: unknown) {
  if (err instanceof AdminApiError) {
    const key = `adminUsers.errors.${err.code}`;
    error.value = te(key) ? t(key) : err.message;
  } else {
    error.value = err instanceof Error ? err.message : String(err);
  }
}

async function reload() {
  error.value = null;
  try {
    await store.fetchAll();
  } catch (err) {
    showError(err);
  }
}

async function grant() {
  const name = username.value.trim();
  if (!name) return;
  granting.value = true;
  error.value = null;
  notice.value = null;
  try {
    const admin = await store.grant(name);
    notice.value = t("adminUsers.granted_notice", { user: admin.username });
    username.value = "";
  } catch (err) {
    showError(err);
  } finally {
    granting.value = false;
  }
}

async function revoke() {
  const target = confirmTarget.value;
  if (!target) return;
  revoking.value = true;
  error.value = null;
  notice.value = null;
  try {
    await store.revoke(target);
    notice.value = t("adminUsers.revoked_notice", { user: target });
  } catch (err) {
    showError(err);
  } finally {
    revoking.value = false;
    confirmTarget.value = null;
  }
}

onMounted(async () => {
  await authStore.fetchProfile();
  checked.value = true;
  if (authStore.isAdmin) await reload();
});
</script>
