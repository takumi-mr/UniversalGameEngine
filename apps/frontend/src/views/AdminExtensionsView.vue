<template>
  <v-app>
    <v-app-bar flat border="none" color="surface">
      <v-btn icon="mdi-arrow-left" variant="text" data-testid="back" @click="back" />
      <v-app-bar-title :class="mobile ? 'text-h6' : 'text-h5'" class="font-weight-bold">
        <v-icon icon="mdi-puzzle" color="primary" class="mr-2" />
        {{ $t("extensionsAdmin.title") }}
      </v-app-bar-title>
      <div v-if="!mobile" class="px-4 text-body-2 text-medium-emphasis">
        {{ $t("common.logged_in_as", { username: authStore.username }) }}
      </div>
    </v-app-bar>

    <v-main style="height: 100vh; height: 100dvh; overflow-y: auto">
      <v-container class="pa-3 pa-sm-6" style="max-width: 960px">
        <v-alert
          v-if="checked && !authStore.isAdmin"
          type="warning"
          variant="tonal"
          data-testid="not-admin"
        >
          {{ $t("extensionsAdmin.not_admin") }}
        </v-alert>

        <template v-else-if="authStore.isAdmin">
          <p class="text-body-1 text-medium-emphasis mb-6">
            {{ $t("extensionsAdmin.description") }}
          </p>

          <!-- アップロード -->
          <v-card class="rounded-xl pa-4 mb-6" border="none">
            <div class="d-flex flex-wrap align-center ga-3">
              <v-file-input
                v-model="file"
                accept=".ugex"
                :label="$t('extensionsAdmin.file_label')"
                prepend-icon="mdi-package-variant"
                density="comfortable"
                hide-details
                class="flex-grow-1"
                style="min-width: 240px"
                data-testid="file"
              />
              <v-btn
                color="primary"
                variant="flat"
                prepend-icon="mdi-upload"
                class="rounded-lg"
                :loading="installing"
                :disabled="!selectedFile"
                data-testid="install"
                @click="install"
              >
                {{ $t("extensionsAdmin.install") }}
              </v-btn>
            </div>
            <p class="text-caption text-medium-emphasis mt-3 mb-0">
              {{ $t("extensionsAdmin.file_hint") }}
            </p>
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
            <div>{{ error.message }}</div>
            <ul v-if="error.reports" class="mt-2 pl-4" data-testid="conformance">
              <template v-for="report in error.reports" :key="report.type">
                <li v-for="check in report.checks.filter((c) => !c.ok)" :key="check.name">
                  <strong>{{ report.type }}</strong> —
                  {{ $t(`extensionsAdmin.checks.${check.name}`) }}: {{ check.detail }}
                </li>
              </template>
            </ul>
          </v-alert>

          <!-- 一覧 -->
          <div class="d-flex align-center mb-4">
            <h2 class="text-h5 font-weight-bold">{{ $t("extensionsAdmin.installed") }}</h2>
            <v-spacer />
            <v-btn
              icon="mdi-refresh"
              variant="text"
              size="small"
              :loading="store.loading"
              @click="reload"
            />
          </div>

          <v-sheet
            v-if="!store.loading && store.extensions.length === 0"
            class="text-center pa-6 pa-sm-12 rounded-xl"
            color="transparent"
            data-testid="empty"
          >
            <v-icon icon="mdi-puzzle-outline" size="64" color="medium-emphasis" class="mb-4" />
            <p class="text-body-1 text-medium-emphasis">{{ $t("extensionsAdmin.empty") }}</p>
          </v-sheet>

          <v-row v-else>
            <v-col v-for="group in groups" :key="group.id" cols="12" md="6">
              <v-card class="rounded-xl pa-2" border="none" :data-testid="`ext-${group.id}`">
                <v-card-item>
                  <v-card-title class="font-weight-bold">{{ group.id }}</v-card-title>
                  <v-card-subtitle>
                    v{{ group.active.version }} · SDK {{ group.active.sdk }} ·
                    <span :class="group.enabled ? 'text-success' : 'text-medium-emphasis'">
                      {{
                        group.enabled
                          ? $t("extensionsAdmin.enabled")
                          : $t("extensionsAdmin.disabled")
                      }}
                    </span>
                  </v-card-subtitle>
                </v-card-item>
                <v-card-text class="pt-0">
                  <v-chip
                    v-for="game in group.active.games"
                    :key="game.type"
                    size="small"
                    variant="tonal"
                    color="secondary"
                    class="mr-1 mb-1"
                  >
                    {{ game.name }} ({{ game.type }}@{{ game.version }})
                  </v-chip>
                  <div class="text-caption text-medium-emphasis mt-2">
                    <template v-if="group.source === 'store'">
                      {{
                        $t("extensionsAdmin.installed_by", {
                          user: group.active.installedBy,
                          date: formatDate(group.active.installedAt),
                        })
                      }}
                    </template>
                    <template v-else>{{ $t("extensionsAdmin.source_dir") }}</template>
                  </div>

                  <!-- 版の一覧（古い版は作成済みの部屋・リプレイのために残っている。現行に戻せる） -->
                  <div v-if="group.versions.length > 1" class="mt-3" data-testid="versions">
                    <div class="text-caption font-weight-bold mb-1">
                      {{ $t("extensionsAdmin.versions") }}
                    </div>
                    <div
                      v-for="v in group.versions"
                      :key="v.version"
                      class="d-flex align-center text-body-2"
                    >
                      <span>v{{ v.version }}</span>
                      <v-chip
                        v-if="v.active"
                        size="x-small"
                        color="primary"
                        variant="tonal"
                        class="ml-2"
                      >
                        {{ $t("extensionsAdmin.current") }}
                      </v-chip>
                      <v-spacer />
                      <v-btn
                        v-if="!v.active"
                        size="small"
                        variant="text"
                        :loading="toggling === `${group.id}@${v.version}`"
                        :data-testid="`activate-${group.id}@${v.version}`"
                        @click="activate(group.id, v.version)"
                      >
                        {{ $t("extensionsAdmin.activate") }}
                      </v-btn>
                    </div>
                  </div>
                </v-card-text>
                <v-card-actions v-if="group.source === 'store'">
                  <v-spacer />
                  <v-btn
                    :color="group.enabled ? 'error' : 'primary'"
                    variant="text"
                    :loading="toggling === group.id"
                    :data-testid="`toggle-${group.id}`"
                    @click="toggle(group)"
                  >
                    {{
                      group.enabled ? $t("extensionsAdmin.disable") : $t("extensionsAdmin.enable")
                    }}
                  </v-btn>
                </v-card-actions>
              </v-card>
            </v-col>
          </v-row>
          <p class="text-caption text-medium-emphasis mt-4">
            {{ $t("extensionsAdmin.disable_note") }}
          </p>
        </template>
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
// 管理者向け: ゲームの拡張機能（.ugex）のインストール・更新（新しい版のアップロード）・現行の版の切り替え・有効/無効。
// 権限の判定はサーバーが API ごとに行うので、ここでの isAdmin は画面の出し分けにだけ使う。
import { computed, onMounted, ref } from "vue";
import { compareRulesVersions } from "@engine/sdk";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useDisplay } from "vuetify";
import { useAuthStore } from "@/store/auth";
import {
  ExtensionAdminError,
  useExtensionsAdminStore,
  type AdminExtensionView,
  type ConformanceReportView,
} from "@/store/extensionsAdmin";

const router = useRouter();
const { t, te, locale } = useI18n();
const { mobile } = useDisplay();
const authStore = useAuthStore();
const store = useExtensionsAdminStore();

const checked = ref(false);
const file = ref<File | File[] | null>(null);
const installing = ref(false);
const toggling = ref<string | null>(null);
const notice = ref<string | null>(null);
const error = ref<{ message: string; reports?: ConformanceReportView[] } | null>(null);

// v-file-input は単一でも配列を返すことがある
const selectedFile = computed(
  () => (Array.isArray(file.value) ? file.value[0] : file.value) ?? null,
);

const back = () => router.push("/selection");

const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(locale.value === "ja" ? "ja-JP" : "en-US") : "";

function showError(err: unknown) {
  if (err instanceof ExtensionAdminError) {
    const key = `extensionsAdmin.errors.${err.code}`;
    error.value = {
      message: te(key)
        ? `${t(key)}${err.message !== err.code ? ` (${err.message})` : ""}`
        : err.message,
      reports: err.reports,
    };
  } else {
    error.value = { message: err instanceof Error ? err.message : String(err) };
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

async function install() {
  const target = selectedFile.value;
  if (!target) return;
  installing.value = true;
  error.value = null;
  notice.value = null;
  try {
    await store.install(target);
    notice.value = t("extensionsAdmin.installed_notice", { name: target.name });
    file.value = null;
  } catch (err) {
    showError(err);
  } finally {
    installing.value = false;
  }
}

/** 拡張機能ごとにまとめた表示（API は版ごとに 1 行返す） */
interface ExtensionGroup {
  id: string;
  source: AdminExtensionView["source"];
  enabled: boolean;
  /** 現行の版（無ければ最新の版） */
  active: AdminExtensionView;
  /** 全ての版（新しい順） */
  versions: AdminExtensionView[];
}

const groups = computed<ExtensionGroup[]>(() => {
  const byId = new Map<string, AdminExtensionView[]>();
  for (const ext of store.extensions) byId.set(ext.id, [...(byId.get(ext.id) ?? []), ext]);
  return [...byId.entries()].map(([id, versions]) => {
    const sorted = [...versions].sort((a, b) => compareRulesVersions(b.version, a.version));
    const active = versions.find((v) => v.active) ?? sorted[0]!;
    return { id, source: active.source, enabled: active.enabled, active, versions: sorted };
  });
});

async function toggle(group: ExtensionGroup) {
  toggling.value = group.id;
  error.value = null;
  try {
    await store.setEnabled(group.id, !group.enabled);
  } catch (err) {
    showError(err);
  } finally {
    toggling.value = null;
  }
}

async function activate(id: string, version: string) {
  toggling.value = `${id}@${version}`;
  error.value = null;
  try {
    await store.activate(id, version);
    notice.value = t("extensionsAdmin.activated_notice", { id, version });
  } catch (err) {
    showError(err);
  } finally {
    toggling.value = null;
  }
}

onMounted(async () => {
  await authStore.fetchProfile();
  checked.value = true;
  if (authStore.isAdmin) await reload();
});
</script>
