<template>
  <v-app>
    <v-app-bar flat border="none" color="surface">
      <v-btn icon="mdi-arrow-left" variant="text" data-testid="back" @click="back" />
      <v-app-bar-title :class="mobile ? 'text-h6' : 'text-h5'" class="font-weight-bold">
        <v-icon icon="mdi-clipboard-text-clock" color="primary" class="mr-2" />
        {{ $t("auditLog.title") }}
      </v-app-bar-title>
      <div v-if="!mobile" class="px-4 text-body-2 text-medium-emphasis">
        {{ $t("common.logged_in_as", { username: authStore.username }) }}
      </div>
    </v-app-bar>

    <v-main style="height: 100vh; height: 100dvh; overflow-y: auto">
      <v-container class="pa-3 pa-sm-6" style="max-width: 1100px">
        <v-alert
          v-if="checked && !authStore.isAdmin"
          type="warning"
          variant="tonal"
          data-testid="not-admin"
        >
          {{ $t("auditLog.not_admin") }}
        </v-alert>

        <template v-else-if="authStore.isAdmin">
          <p class="text-body-1 text-medium-emphasis mb-6">
            {{ $t("auditLog.description") }}
          </p>

          <!-- 絞り込み -->
          <v-card class="rounded-xl pa-4 mb-4" border="none">
            <form class="d-flex flex-wrap align-center ga-3" @submit.prevent="apply">
              <v-select
                v-model="action"
                :items="actionItems"
                :label="$t('auditLog.filter_action')"
                density="comfortable"
                hide-details
                clearable
                style="min-width: 220px; flex: 2 1 220px"
                data-testid="filter-action"
              />
              <v-text-field
                v-model="actor"
                :label="$t('auditLog.filter_actor')"
                density="comfortable"
                hide-details
                clearable
                autocomplete="off"
                style="min-width: 160px; flex: 1 1 160px"
                data-testid="filter-actor"
              />
              <v-select
                v-model="outcome"
                :items="outcomeItems"
                :label="$t('auditLog.filter_outcome')"
                density="comfortable"
                hide-details
                clearable
                style="min-width: 140px; flex: 1 1 140px"
                data-testid="filter-outcome"
              />
              <v-btn
                type="submit"
                color="primary"
                variant="flat"
                class="rounded-lg"
                prepend-icon="mdi-magnify"
                :loading="store.loading"
                data-testid="apply"
              >
                {{ $t("auditLog.apply") }}
              </v-btn>
            </form>
          </v-card>

          <v-alert v-if="error" type="error" variant="tonal" class="mb-4" data-testid="error">
            {{ error }}
          </v-alert>

          <v-card class="rounded-xl" border="none">
            <div
              v-if="!store.loading && store.events.length === 0"
              class="pa-6 text-center text-medium-emphasis"
              data-testid="empty"
            >
              {{ $t("auditLog.empty") }}
            </div>
            <v-table v-else density="comfortable" class="bg-transparent">
              <thead>
                <tr>
                  <th>{{ $t("auditLog.col_time") }}</th>
                  <th>{{ $t("auditLog.col_actor") }}</th>
                  <th>{{ $t("auditLog.col_action") }}</th>
                  <th>{{ $t("auditLog.col_target") }}</th>
                  <th>{{ $t("auditLog.col_detail") }}</th>
                  <th>{{ $t("auditLog.col_ip") }}</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="event in store.events"
                  :key="event.id"
                  :data-testid="`event-${event.id}`"
                >
                  <td class="text-no-wrap">{{ formatDate(event.at) }}</td>
                  <td class="text-no-wrap">{{ event.actor ?? "—" }}</td>
                  <td class="text-no-wrap">
                    <v-chip
                      size="small"
                      variant="tonal"
                      :color="event.outcome === 'failure' ? 'error' : 'primary'"
                      :prepend-icon="event.outcome === 'failure' ? 'mdi-alert-circle' : undefined"
                      :data-testid="`action-${event.id}`"
                    >
                      {{ actionLabel(event.action) }}
                    </v-chip>
                  </td>
                  <td class="target">
                    <template v-if="event.target">
                      <span class="text-medium-emphasis">{{ targetType(event.target.type) }}</span>
                      {{ event.target.id }}
                    </template>
                  </td>
                  <td class="detail text-caption">{{ formatDetail(event.detail) }}</td>
                  <td class="text-no-wrap text-caption text-medium-emphasis">
                    {{ event.ip ?? "" }}
                  </td>
                </tr>
              </tbody>
            </v-table>
          </v-card>

          <div v-if="store.next" class="d-flex justify-center mt-4">
            <v-btn
              variant="tonal"
              class="rounded-lg"
              :loading="store.loading"
              data-testid="more"
              @click="more"
            >
              {{ $t("auditLog.more") }}
            </v-btn>
          </div>
          <p class="text-caption text-medium-emphasis mt-4">
            {{ $t("auditLog.note") }}
          </p>
        </template>
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
// 管理者向け: 監査ログ（認証・管理者・拡張機能・ボットの操作の記録）を新しい順に見る。
// 書き換え・削除はできない。権限の判定はサーバーが行うので、ここでの isAdmin は画面の出し分けにだけ使う。
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useDisplay } from "vuetify";
import { useAuthStore } from "@/store/auth";
import { AuditApiError, useAuditLogStore, type AuditEventView } from "@/store/auditLog";

const router = useRouter();
const { t, te, locale } = useI18n();
const { mobile } = useDisplay();
const authStore = useAuthStore();
const store = useAuditLogStore();

const checked = ref(false);
const error = ref<string | null>(null);
const action = ref<string | null>(null);
const actor = ref<string | null>(null);
const outcome = ref<"success" | "failure" | null>(null);

const back = () => router.push("/selection");

const actionLabel = (value: string) => {
  // i18n のキーは "." で区切られるので、操作名（auth.login など）の "." は "_" にする
  const key = `auditLog.actions.${value.replace(/\./g, "_")}`;
  return te(key) ? t(key) : value;
};
const targetType = (value: string) => {
  const key = `auditLog.targets.${value}`;
  return te(key) ? t(key) : value;
};

const actionItems = computed(() =>
  store.actions.map((value) => ({ value, title: actionLabel(value) })),
);
const outcomeItems = computed(() => [
  { value: "success", title: t("auditLog.outcome_success") },
  { value: "failure", title: t("auditLog.outcome_failure") },
]);

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(locale.value === "ja" ? "ja-JP" : "en-US");

const formatDetail = (detail: AuditEventView["detail"]) =>
  detail
    ? Object.entries(detail)
        .map(([key, value]) => `${key}: ${String(value)}`)
        .join(" · ")
    : "";

function showError(err: unknown) {
  if (err instanceof AuditApiError) {
    const key = `auditLog.errors.${err.code}`;
    error.value = te(key) ? t(key) : err.message;
  } else {
    error.value = err instanceof Error ? err.message : String(err);
  }
}

async function apply() {
  error.value = null;
  try {
    await store.fetchFirst({
      ...(action.value ? { action: action.value } : {}),
      ...(actor.value?.trim() ? { actor: actor.value.trim() } : {}),
      ...(outcome.value ? { outcome: outcome.value } : {}),
    });
  } catch (err) {
    showError(err);
  }
}

async function more() {
  error.value = null;
  try {
    await store.fetchMore();
  } catch (err) {
    showError(err);
  }
}

onMounted(async () => {
  await authStore.fetchProfile();
  checked.value = true;
  if (authStore.isAdmin) await apply();
});
</script>

<style scoped>
.target,
.detail {
  word-break: break-all;
  min-width: 140px;
}
</style>
