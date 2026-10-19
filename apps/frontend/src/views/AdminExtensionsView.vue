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

          <!-- ストア（登録したリポジトリから探して入れる） -->
          <v-card
            class="rounded-xl pa-4 mb-4 d-flex flex-wrap align-center ga-3"
            border="none"
            color="primary"
            variant="tonal"
          >
            <v-icon icon="mdi-storefront" size="32" />
            <div class="flex-grow-1" style="min-width: 200px">
              <div class="text-subtitle-1 font-weight-bold">{{ $t("extensionStore.title") }}</div>
              <div class="text-body-2">{{ $t("extensionStore.nav_hint") }}</div>
            </div>
            <v-btn
              color="primary"
              variant="flat"
              class="rounded-lg"
              append-icon="mdi-arrow-right"
              data-testid="open-store"
              @click="router.push('/admin/extensions/store')"
            >
              {{ $t("extensionStore.open") }}
            </v-btn>
          </v-card>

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

          <!-- デスクトップ版のオフラインモードだけ: 信頼する鍵（署名を確かめる鍵）を足せる -->
          <DesktopTrustedKeys v-if="isDesktopOffline" />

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
                    <template v-if="group.loaded">
                      v{{ group.active.version }} · SDK {{ group.active.sdk }} ·
                      <span :class="group.enabled ? 'text-success' : 'text-medium-emphasis'">
                        {{
                          group.enabled
                            ? $t("extensionsAdmin.enabled")
                            : $t("extensionsAdmin.disabled")
                        }}
                      </span>
                    </template>
                    <span v-else class="text-error" data-testid="not-loaded">
                      {{ $t("extensionsAdmin.not_loaded") }}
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

                  <!-- 版の一覧（古い版は作成済みの部屋・リプレイのために残っている。現行に戻せる・版ごとに止められる） -->
                  <div class="mt-3" data-testid="versions">
                    <div class="text-caption font-weight-bold mb-1">
                      {{ $t("extensionsAdmin.versions") }}
                    </div>
                    <div
                      v-for="v in group.versions"
                      :key="v.version"
                      class="py-1"
                      :data-testid="`version-${group.id}@${v.version}`"
                    >
                      <div class="d-flex align-center flex-wrap ga-1 text-body-2">
                        <span>v{{ v.version }}</span>
                        <v-chip v-if="v.active" size="x-small" color="primary" variant="tonal">
                          {{ $t("extensionsAdmin.current") }}
                        </v-chip>
                        <v-chip
                          v-if="v.signature?.status === 'trusted'"
                          size="x-small"
                          color="success"
                          variant="tonal"
                          prepend-icon="mdi-check-decagram"
                          data-testid="signed"
                        >
                          {{ $t("extensionsAdmin.signed_by", { name: v.signature.keyName }) }}
                        </v-chip>
                        <v-chip
                          v-else-if="v.signature?.status === 'unsigned-allowed'"
                          size="x-small"
                          color="warning"
                          variant="tonal"
                          prepend-icon="mdi-alert"
                        >
                          {{ $t("extensionsAdmin.unsigned_allowed") }}
                        </v-chip>
                        <v-spacer />
                        <v-btn
                          v-if="v.state === 'loaded' && !v.active"
                          size="small"
                          variant="text"
                          :loading="toggling === `${group.id}@${v.version}`"
                          :data-testid="`activate-${group.id}@${v.version}`"
                          @click="activate(group.id, v.version)"
                        >
                          {{ $t("extensionsAdmin.activate") }}
                        </v-btn>
                        <template v-if="v.source === 'store'">
                          <v-btn
                            v-if="v.rejection?.code === 'REVOKED'"
                            size="small"
                            variant="text"
                            color="primary"
                            :loading="toggling === `revoke:${group.id}@${v.version}`"
                            :data-testid="`unrevoke-${group.id}@${v.version}`"
                            @click="unrevoke(group.id, v.version)"
                          >
                            {{ $t("extensionsAdmin.unrevoke") }}
                          </v-btn>
                          <v-btn
                            v-else
                            size="small"
                            variant="text"
                            color="error"
                            :data-testid="`revoke-${group.id}@${v.version}`"
                            @click="openRevoke(group.id, v.version)"
                          >
                            {{ $t("extensionsAdmin.revoke") }}
                          </v-btn>
                        </template>
                      </div>
                      <!-- 読み込まなかった理由（署名・停止） -->
                      <div
                        v-if="v.rejection"
                        class="text-caption text-error mt-1"
                        :data-testid="`rejection-${v.rejection.code}`"
                      >
                        {{ rejectionText(v.rejection) }}
                        <template v-if="v.rejection.revoked">
                          —
                          {{
                            $t("extensionsAdmin.revoked_by", {
                              user: v.rejection.revoked.by,
                              date: formatDate(v.rejection.revoked.at),
                            })
                          }}<template v-if="v.rejection.revoked.reason"
                            >: {{ v.rejection.revoked.reason }}</template
                          >
                        </template>
                      </div>
                    </div>
                  </div>
                </v-card-text>
                <v-card-actions v-if="group.source === 'store' && group.loaded">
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

          <!-- 版を止める（理由は任意） -->
          <v-dialog v-model="revokeDialog" max-width="480">
            <v-card v-if="revoking" class="rounded-xl pa-2" data-testid="revoke-dialog">
              <v-card-title class="text-wrap">
                {{
                  $t("extensionsAdmin.revoke_title", {
                    id: revoking.id,
                    version: revoking.version,
                  })
                }}
              </v-card-title>
              <v-card-text>
                <p class="text-body-2 mb-4">{{ $t("extensionsAdmin.revoke_text") }}</p>
                <v-text-field
                  v-model="revokeReason"
                  :label="$t('extensionsAdmin.revoke_reason')"
                  density="comfortable"
                  maxlength="500"
                  hide-details
                  data-testid="revoke-reason"
                />
              </v-card-text>
              <v-card-actions>
                <v-spacer />
                <v-btn variant="text" @click="revokeDialog = false">
                  {{ $t("extensionsAdmin.cancel") }}
                </v-btn>
                <v-btn
                  color="error"
                  variant="flat"
                  :loading="toggling === `revoke:${revoking.id}@${revoking.version}`"
                  data-testid="revoke-confirm"
                  @click="confirmRevoke"
                >
                  {{ $t("extensionsAdmin.revoke") }}
                </v-btn>
              </v-card-actions>
            </v-card>
          </v-dialog>
        </template>
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import DesktopTrustedKeys from "@/components/admin/DesktopTrustedKeys.vue";
import { IS_OFFLINE, IS_LAN_CLIENT } from "@/config";

/** デスクトップ版のオフラインモードのホスト（信頼する鍵は main が持つ） */
const isDesktopOffline = IS_OFFLINE && !IS_LAN_CLIENT;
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
  type RejectionView,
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
    const { signatureAdded } = await store.install(target);
    notice.value = signatureAdded
      ? t("extensionsAdmin.signature_added_notice", { name: target.name })
      : t("extensionsAdmin.installed_notice", { name: target.name });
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
  /** 読み込んだ版が 1 つでもあるか（全部が署名で断られた・止めたなら false） */
  loaded: boolean;
  /** 現行の版（無ければ読み込んだ最新の版、それも無ければ最新の版） */
  active: AdminExtensionView;
  /** 全ての版（新しい順。読み込まなかった版も） */
  versions: AdminExtensionView[];
}

/** 版の並び（版の書式でないもの = manifest の読めない手で置いたバンドルは並べ替えない） */
const byVersionDesc = (a: AdminExtensionView, b: AdminExtensionView) => {
  try {
    return compareRulesVersions(b.version, a.version);
  } catch {
    return 0;
  }
};

const groups = computed<ExtensionGroup[]>(() => {
  const byId = new Map<string, AdminExtensionView[]>();
  for (const ext of store.extensions) byId.set(ext.id, [...(byId.get(ext.id) ?? []), ext]);
  return [...byId.entries()].map(([id, versions]) => {
    const sorted = [...versions].sort(byVersionDesc);
    const loaded = sorted.filter((v) => v.state === "loaded");
    const active = loaded.find((v) => v.active) ?? loaded[0] ?? sorted[0]!;
    return {
      id,
      source: active.source,
      enabled: active.enabled,
      loaded: loaded.length > 0,
      active,
      versions: sorted,
    };
  });
});

/** 読み込まなかった理由の文言（文言が無ければサーバーのメッセージ） */
function rejectionText(rejection: RejectionView): string {
  const key = `extensionsAdmin.rejections.${rejection.code}`;
  if (!te(key)) return rejection.message;
  const text = t(key, { keyId: rejection.keyId ?? "" });
  return rejection.code === "LOAD_FAILED" ? `${text} (${rejection.message})` : text;
}

const revokeDialog = ref(false);
const revoking = ref<{ id: string; version: string } | null>(null);
const revokeReason = ref("");

function openRevoke(id: string, version: string) {
  revoking.value = { id, version };
  revokeReason.value = "";
  revokeDialog.value = true;
}

async function confirmRevoke() {
  const target = revoking.value;
  if (!target) return;
  toggling.value = `revoke:${target.id}@${target.version}`;
  error.value = null;
  try {
    await store.setRevoked(target.id, target.version, true, revokeReason.value.trim() || undefined);
    notice.value = t("extensionsAdmin.revoked_notice", target);
    revokeDialog.value = false;
  } catch (err) {
    showError(err);
  } finally {
    toggling.value = null;
  }
}

async function unrevoke(id: string, version: string) {
  toggling.value = `revoke:${id}@${version}`;
  error.value = null;
  try {
    const status = await store.setRevoked(id, version, false);
    notice.value = t(
      status === "loaded"
        ? "extensionsAdmin.unrevoked_notice"
        : "extensionsAdmin.unrevoke_rejected_notice",
      { id, version },
    );
  } catch (err) {
    showError(err);
  } finally {
    toggling.value = null;
  }
}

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
