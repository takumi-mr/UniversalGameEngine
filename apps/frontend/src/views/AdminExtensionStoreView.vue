<template>
  <v-app>
    <v-app-bar flat border="none" color="surface">
      <v-btn icon="mdi-arrow-left" variant="text" data-testid="back" @click="back" />
      <v-app-bar-title :class="mobile ? 'text-h6' : 'text-h5'" class="font-weight-bold">
        <v-icon icon="mdi-storefront" color="primary" class="mr-2" />
        {{ $t("extensionStore.title") }}
      </v-app-bar-title>
      <v-btn
        icon="mdi-refresh"
        variant="text"
        :loading="store.catalogLoading"
        :disabled="!authStore.isAdmin"
        data-testid="refresh"
        @click="reload(true)"
      />
    </v-app-bar>

    <v-main style="height: 100vh; height: 100dvh; overflow-y: auto">
      <v-container class="pa-3 pa-sm-6" style="max-width: 1100px">
        <v-alert
          v-if="checked && !authStore.isAdmin"
          type="warning"
          variant="tonal"
          data-testid="not-admin"
        >
          {{ $t("extensionsAdmin.not_admin") }}
        </v-alert>

        <template v-else-if="authStore.isAdmin">
          <p class="text-body-1 text-medium-emphasis mb-4">
            {{ $t("extensionStore.description") }}
          </p>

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
                  <strong>{{ report.type }}</strong> — {{ checkName(check.name) }}:
                  {{ check.detail }}
                </li>
              </template>
            </ul>
          </v-alert>

          <!-- 読めなかったリポジトリ -->
          <v-alert
            v-for="repo in failedRepositories"
            :key="repo.url"
            type="warning"
            variant="tonal"
            density="compact"
            class="mb-3"
            :data-testid="`repo-error-${repo.url}`"
          >
            {{ $t("extensionStore.repository_failed", { name: repo.name ?? repo.url }) }}
            <div class="text-caption">{{ repo.error }}</div>
          </v-alert>

          <!-- 絞り込み -->
          <div class="d-flex flex-wrap align-center ga-3 mb-4">
            <v-text-field
              v-model="query"
              :placeholder="$t('extensionStore.search')"
              prepend-inner-icon="mdi-magnify"
              density="comfortable"
              variant="solo-filled"
              flat
              hide-details
              clearable
              class="flex-grow-1"
              style="min-width: 220px"
              data-testid="search"
            />
            <v-select
              v-model="category"
              :items="categoryItems"
              density="comfortable"
              variant="solo-filled"
              flat
              hide-details
              style="max-width: 220px; min-width: 160px"
              data-testid="category"
            />
          </div>
          <v-chip-group v-model="statusFilter" mandatory selected-class="text-primary" class="mb-4">
            <v-chip
              v-for="f in statusFilters"
              :key="f"
              :value="f"
              variant="tonal"
              :data-testid="`filter-${f}`"
            >
              {{ $t(`extensionStore.filters.${f}`) }}
              <span v-if="f === 'update' && updateCount > 0" class="ml-1">({{ updateCount }})</span>
            </v-chip>
          </v-chip-group>

          <!-- 一覧 -->
          <v-sheet
            v-if="!store.catalogLoading && store.repositories.length === 0"
            class="text-center pa-6 pa-sm-10 rounded-xl"
            color="transparent"
            data-testid="no-repositories"
          >
            <v-icon icon="mdi-storefront-outline" size="64" color="medium-emphasis" class="mb-4" />
            <p class="text-body-1 text-medium-emphasis">
              {{ $t("extensionStore.no_repositories") }}
            </p>
          </v-sheet>
          <v-sheet
            v-else-if="!store.catalogLoading && filtered.length === 0"
            class="text-center pa-6 pa-sm-10 rounded-xl"
            color="transparent"
            data-testid="empty"
          >
            <v-icon icon="mdi-magnify-close" size="64" color="medium-emphasis" class="mb-4" />
            <p class="text-body-1 text-medium-emphasis">{{ $t("extensionStore.empty") }}</p>
          </v-sheet>

          <v-row v-else>
            <v-col v-for="entry in filtered" :key="keyOf(entry)" cols="12" sm="6" md="4">
              <v-card
                class="rounded-xl h-100 d-flex flex-column"
                border="none"
                :data-testid="`entry-${entry.id}`"
                @click="openDetails(entry)"
              >
                <v-card-item>
                  <template #prepend>
                    <div class="store-emoji">{{ emojiOf(entry) }}</div>
                  </template>
                  <v-card-title class="font-weight-bold text-wrap">{{
                    nameOf(entry)
                  }}</v-card-title>
                  <v-card-subtitle>
                    v{{ entry.latest.version }} · {{ entry.repositoryName }}
                  </v-card-subtitle>
                </v-card-item>
                <v-card-text class="pt-0 flex-grow-1">
                  <p class="text-body-2 store-description">{{ descriptionOf(entry) }}</p>
                  <div class="mt-2">
                    <v-chip
                      v-if="playersOf(entry)"
                      size="x-small"
                      variant="tonal"
                      prepend-icon="mdi-account-multiple"
                      class="mr-1 mb-1"
                    >
                      {{ playersOf(entry) }}
                    </v-chip>
                    <v-chip
                      v-if="categoryOf(entry)"
                      size="x-small"
                      variant="tonal"
                      class="mr-1 mb-1"
                    >
                      {{ categoryLabel(categoryOf(entry)!) }}
                    </v-chip>
                    <v-chip
                      v-if="!entry.latest.signedBy"
                      size="x-small"
                      color="warning"
                      variant="tonal"
                      prepend-icon="mdi-alert"
                      class="mr-1 mb-1"
                      :title="$t('extensionStore.unsigned_hint')"
                      :data-testid="`unsigned-${entry.id}`"
                    >
                      {{ $t("extensionStore.unsigned") }}
                    </v-chip>
                    <v-chip
                      v-if="entry.latest.games.length > 1"
                      size="x-small"
                      variant="tonal"
                      class="mr-1 mb-1"
                    >
                      {{ $t("extensionStore.game_count", { n: entry.latest.games.length }) }}
                    </v-chip>
                  </div>
                </v-card-text>
                <v-card-actions>
                  <span
                    v-if="entry.installed"
                    class="text-caption text-medium-emphasis ml-2"
                    :data-testid="`installed-${entry.id}`"
                  >
                    {{
                      $t("extensionStore.installed_version", {
                        version: entry.installed.activeVersion ?? entry.installed.versions[0],
                      })
                    }}
                  </span>
                  <v-spacer />
                  <v-btn
                    v-if="entry.status === 'available' || entry.status === 'update'"
                    color="primary"
                    variant="flat"
                    class="rounded-lg"
                    :prepend-icon="entry.status === 'update' ? 'mdi-update' : 'mdi-download'"
                    :loading="installing === keyOf(entry)"
                    :disabled="installing !== null"
                    :data-testid="`install-${entry.id}`"
                    @click.stop="install(entry)"
                  >
                    {{
                      entry.status === "update"
                        ? $t("extensionStore.update", { version: entry.latest.version })
                        : $t("extensionStore.install")
                    }}
                  </v-btn>
                  <v-chip
                    v-else-if="entry.status === 'installed'"
                    color="success"
                    variant="tonal"
                    prepend-icon="mdi-check"
                    :data-testid="`status-${entry.id}`"
                  >
                    {{ $t("extensionStore.status.installed") }}
                  </v-chip>
                  <v-chip
                    v-else
                    color="warning"
                    variant="tonal"
                    prepend-icon="mdi-alert"
                    :data-testid="`status-${entry.id}`"
                  >
                    {{ $t("extensionStore.status.incompatible") }}
                  </v-chip>
                </v-card-actions>
              </v-card>
            </v-col>
          </v-row>

          <!-- リポジトリの管理 -->
          <h2 class="text-h6 font-weight-bold mt-8 mb-2">
            {{ $t("extensionStore.repositories") }}
          </h2>
          <p class="text-body-2 text-medium-emphasis mb-3">
            {{ $t("extensionStore.repositories_hint") }}
          </p>
          <v-card class="rounded-xl pa-2 mb-4" border="none" data-testid="repositories">
            <v-list bg-color="transparent" density="comfortable">
              <v-list-item
                v-for="repo in store.repositories"
                :key="repo.url"
                :data-testid="`repo-${repo.url}`"
              >
                <template #prepend>
                  <v-icon
                    :icon="repo.ok ? 'mdi-source-repository' : 'mdi-alert-circle'"
                    :color="repo.ok ? undefined : 'warning'"
                  />
                </template>
                <v-list-item-title>
                  {{ repo.name ?? repo.title ?? repo.url }}
                  <v-chip v-if="repo.origin === 'env'" size="x-small" variant="tonal" class="ml-1">
                    {{ $t("extensionStore.from_env") }}
                  </v-chip>
                  <v-chip
                    v-if="repo.hasToken"
                    size="x-small"
                    variant="tonal"
                    prepend-icon="mdi-key"
                    class="ml-1"
                  >
                    {{ $t("extensionStore.has_token") }}
                  </v-chip>
                </v-list-item-title>
                <v-list-item-subtitle class="text-wrap">
                  {{ repo.url }}
                  <template v-if="repo.ok">
                    · {{ $t("extensionStore.extension_count", { n: repo.count }) }}</template
                  >
                </v-list-item-subtitle>
                <template v-if="repo.origin === 'admin'" #append>
                  <v-btn
                    icon="mdi-delete"
                    variant="text"
                    size="small"
                    color="error"
                    :loading="removing === repo.url"
                    :data-testid="`remove-${repo.url}`"
                    @click="removeRepository(repo.url)"
                  />
                </template>
              </v-list-item>
            </v-list>
            <v-divider v-if="store.repositories.length > 0" class="my-2" />
            <div class="pa-2">
              <div class="d-flex flex-wrap ga-3">
                <v-text-field
                  v-model="newRepo.url"
                  :label="$t('extensionStore.repository_url')"
                  placeholder="https://example.com/uge-repository.json"
                  density="comfortable"
                  hide-details
                  class="flex-grow-1"
                  style="min-width: 260px"
                  data-testid="repo-url"
                />
                <v-text-field
                  v-model="newRepo.name"
                  :label="$t('extensionStore.repository_name')"
                  density="comfortable"
                  hide-details
                  style="min-width: 160px; max-width: 240px"
                  data-testid="repo-name"
                />
              </div>
              <div class="d-flex flex-wrap align-center ga-3 mt-3">
                <v-text-field
                  v-model="newRepo.token"
                  :label="$t('extensionStore.repository_token')"
                  type="password"
                  autocomplete="off"
                  density="comfortable"
                  hide-details
                  class="flex-grow-1"
                  style="min-width: 220px"
                  data-testid="repo-token"
                />
                <v-btn
                  color="primary"
                  variant="flat"
                  prepend-icon="mdi-plus"
                  class="rounded-lg"
                  :loading="adding"
                  :disabled="!newRepo.url.trim()"
                  data-testid="add-repo"
                  @click="addRepository"
                >
                  {{ $t("extensionStore.add_repository") }}
                </v-btn>
              </div>
              <p class="text-caption text-medium-emphasis mt-2 mb-0">
                {{ $t("extensionStore.token_hint") }}
              </p>
            </div>
          </v-card>

          <!-- 詳細 -->
          <v-dialog v-model="detailsOpen" max-width="640" scrollable>
            <v-card v-if="selected" class="rounded-xl" data-testid="details">
              <v-card-item>
                <template #prepend>
                  <div class="store-emoji">{{ emojiOf(selected) }}</div>
                </template>
                <v-card-title class="font-weight-bold text-wrap">
                  {{ nameOf(selected) }}
                </v-card-title>
                <v-card-subtitle class="text-wrap">
                  {{ selected.id }} · {{ selected.repositoryName }}
                  <template v-if="selected.author"> · {{ selected.author }}</template>
                </v-card-subtitle>
              </v-card-item>
              <v-card-text>
                <p class="text-body-2 mb-3" style="white-space: pre-line">
                  {{ descriptionOf(selected) }}
                </p>
                <a
                  v-if="selected.homepage"
                  :href="selected.homepage"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-body-2"
                >
                  <v-icon icon="mdi-open-in-new" size="small" /> {{ selected.homepage }}
                </a>
                <div v-if="selected.tags.length" class="mt-2">
                  <v-chip
                    v-for="tag in selected.tags"
                    :key="tag"
                    size="x-small"
                    variant="outlined"
                    class="mr-1 mb-1"
                  >
                    {{ tag }}
                  </v-chip>
                </div>

                <div class="text-subtitle-2 font-weight-bold mt-4 mb-1">
                  {{ $t("extensionStore.games") }}
                </div>
                <div v-for="game in selected.latest.games" :key="game.type" class="mb-2">
                  <div class="text-body-2">
                    {{ game.emoji ?? "🎲" }} <strong>{{ gameName(game) }}</strong>
                    <span class="text-medium-emphasis"> ({{ game.type }}@{{ game.version }})</span>
                    <template v-if="gamePlayers(game)"> · {{ gamePlayers(game) }}</template>
                  </div>
                  <div
                    v-if="selected.latest.games.length > 1 && gameDescription(game)"
                    class="text-caption text-medium-emphasis"
                  >
                    {{ gameDescription(game) }}
                  </div>
                </div>

                <div class="text-subtitle-2 font-weight-bold mt-4 mb-1">
                  {{ $t("extensionsAdmin.versions") }}
                </div>
                <div
                  v-for="v in selected.versions"
                  :key="v.version"
                  class="d-flex align-center flex-wrap ga-1 py-1 text-body-2"
                  :data-testid="`details-version-${v.version}`"
                >
                  <span>v{{ v.version }}</span>
                  <span class="text-caption text-medium-emphasis">
                    · SDK {{ v.sdk }} · {{ formatSize(v.size) }}
                    <template v-if="v.publishedAt"> · {{ formatDate(v.publishedAt) }}</template>
                  </span>
                  <v-chip
                    v-if="v.signedBy"
                    size="x-small"
                    variant="tonal"
                    prepend-icon="mdi-draw-pen"
                    :title="$t('extensionStore.signed_by_hint')"
                  >
                    {{ v.signedBy }}
                  </v-chip>
                  <v-chip v-if="!v.compatible" size="x-small" color="warning" variant="tonal">
                    {{ $t("extensionStore.status.incompatible") }}
                  </v-chip>
                  <v-spacer />
                  <v-chip
                    v-if="selected.installed?.versions.includes(v.version)"
                    size="x-small"
                    color="success"
                    variant="tonal"
                  >
                    {{
                      selected.installed.activeVersion === v.version
                        ? $t("extensionsAdmin.current")
                        : $t("extensionStore.status.installed")
                    }}
                  </v-chip>
                  <v-btn
                    v-else-if="v.compatible"
                    size="small"
                    variant="text"
                    color="primary"
                    :loading="installing === `${keyOf(selected)}@${v.version}`"
                    :disabled="installing !== null"
                    :data-testid="`install-version-${v.version}`"
                    @click="install(selected, v.version)"
                  >
                    {{ $t("extensionStore.install") }}
                  </v-btn>
                </div>
                <p class="text-caption text-medium-emphasis mt-3 mb-0">
                  {{ $t("extensionStore.trust_note") }}
                </p>
              </v-card-text>
              <v-card-actions>
                <v-spacer />
                <v-btn variant="text" @click="detailsOpen = false">
                  {{ $t("extensionStore.close") }}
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
// 管理者向けのストア: 登録したリポジトリ（カタログ）の拡張機能を探して、インストール・更新する。
// 取ってくるのも検査（署名・適合性テスト）もサーバーが行う。ここは並べて選ばせるだけ。
// リポジトリの追加・削除もここで行う（環境変数 EXTENSION_REPOSITORIES のものは外せない）
import { computed, onMounted, reactive, ref } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useDisplay } from "vuetify";
import { useAuthStore } from "@/store/auth";
import {
  ExtensionAdminError,
  useExtensionsAdminStore,
  type CatalogEntryView,
  type CatalogGameView,
  type ConformanceReportView,
} from "@/store/extensionsAdmin";

const router = useRouter();
const { t, te, locale } = useI18n();
const { mobile } = useDisplay();
const authStore = useAuthStore();
const store = useExtensionsAdminStore();

const checked = ref(false);
const notice = ref<string | null>(null);
const error = ref<{ message: string; reports?: ConformanceReportView[] } | null>(null);
const installing = ref<string | null>(null);
const removing = ref<string | null>(null);
const adding = ref(false);
const newRepo = reactive({ url: "", name: "", token: "" });

const query = ref<string | null>("");
const category = ref<string>("all");
const statusFilters = ["all", "available", "update", "installed"] as const;
const statusFilter = ref<(typeof statusFilters)[number]>("all");

const back = () => router.push("/admin/extensions");

const keyOf = (entry: CatalogEntryView) => `${entry.repository}#${entry.id}`;

/** ロケールの文言（無ければカタログの値） */
const gameName = (game: CatalogGameView) => game.messages?.[locale.value]?.name ?? game.name;
const gameDescription = (game: CatalogGameView) =>
  game.messages?.[locale.value]?.description ?? game.description ?? "";
const gamePlayers = (game: CatalogGameView) => {
  const { minPlayers: min, maxPlayers: max } = game;
  if (min === undefined || max === undefined) return "";
  return min === max
    ? t("extensionStore.players_exact", { n: min })
    : t("extensionStore.players_range", { min, max });
};

const single = (entry: CatalogEntryView) =>
  entry.latest.games.length === 1 ? entry.latest.games[0] : undefined;
const nameOf = (entry: CatalogEntryView) => {
  const game = single(entry);
  return game?.messages?.[locale.value]?.name ?? entry.name;
};
const descriptionOf = (entry: CatalogEntryView) => {
  const game = single(entry);
  return game?.messages?.[locale.value]?.description ?? entry.description ?? "";
};
const emojiOf = (entry: CatalogEntryView) => entry.latest.games[0]?.emoji ?? "🧩";
const playersOf = (entry: CatalogEntryView) => {
  const game = single(entry);
  return game ? gamePlayers(game) : "";
};
const categoryOf = (entry: CatalogEntryView) => entry.latest.games[0]?.category;
const categoryLabel = (c: string) => {
  const key = `extensionStore.categories.${c}`;
  return te(key) ? t(key) : c;
};

const categoryItems = computed(() => {
  const found = new Set<string>();
  for (const entry of store.catalog) {
    for (const game of entry.latest.games) if (game.category) found.add(game.category);
  }
  return [
    { title: t("extensionStore.all_categories"), value: "all" },
    ...[...found].sort().map((c) => ({ title: categoryLabel(c), value: c })),
  ];
});

const updateCount = computed(() => store.catalog.filter((e) => e.status === "update").length);

const failedRepositories = computed(() => store.repositories.filter((r) => !r.ok));

/** 検索: 名前・説明・id・タグ・ゲームの名前（ロケールの文言も） */
function matches(entry: CatalogEntryView, text: string): boolean {
  const haystack = [
    nameOf(entry),
    entry.name,
    entry.id,
    descriptionOf(entry),
    entry.author ?? "",
    ...entry.tags,
    ...entry.latest.games.flatMap((g) => [g.name, g.type, gameName(g)]),
  ]
    .join("\n")
    .toLowerCase();
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

const filtered = computed(() =>
  store.catalog
    .filter((e) => matches(e, query.value ?? ""))
    .filter(
      (e) => category.value === "all" || e.latest.games.some((g) => g.category === category.value),
    )
    .filter((e) => statusFilter.value === "all" || e.status === statusFilter.value)
    // 更新があるもの → 入れていないもの → 入れたもの → 動かせないもの、の順に名前順
    .sort((a, b) => {
      const order = { update: 0, available: 1, installed: 2, incompatible: 3 } as const;
      return order[a.status] - order[b.status] || nameOf(a).localeCompare(nameOf(b));
    }),
);

const selected = ref<CatalogEntryView | null>(null);
const detailsOpen = ref(false);
function openDetails(entry: CatalogEntryView) {
  selected.value = entry;
  detailsOpen.value = true;
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(locale.value === "ja" ? "ja-JP" : "en-US");
const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const checkName = (name: string) => {
  const key = `extensionsAdmin.checks.${name}`;
  return te(key) ? t(key) : name;
};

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

async function reload(refresh = false) {
  error.value = null;
  try {
    await store.fetchCatalog(refresh);
  } catch (err) {
    showError(err);
  }
}

async function install(entry: CatalogEntryView, version?: string) {
  installing.value = version ? `${keyOf(entry)}@${version}` : keyOf(entry);
  error.value = null;
  notice.value = null;
  try {
    const result = await store.installFromCatalog(entry.repository, entry.id, version);
    notice.value = t("extensionStore.installed_notice", {
      name: nameOf(entry),
      version: result.version,
    });
    detailsOpen.value = false;
  } catch (err) {
    showError(err);
    detailsOpen.value = false;
  } finally {
    installing.value = null;
  }
}

async function addRepository() {
  adding.value = true;
  error.value = null;
  notice.value = null;
  try {
    await store.addRepository({
      url: newRepo.url.trim(),
      ...(newRepo.name.trim() ? { name: newRepo.name.trim() } : {}),
      ...(newRepo.token.trim() ? { token: newRepo.token.trim() } : {}),
    });
    notice.value = t("extensionStore.repository_added");
    newRepo.url = "";
    newRepo.name = "";
    newRepo.token = "";
  } catch (err) {
    showError(err);
  } finally {
    adding.value = false;
  }
}

async function removeRepository(url: string) {
  if (!window.confirm(t("extensionStore.remove_confirm", { url }))) return;
  removing.value = url;
  error.value = null;
  try {
    await store.removeRepository(url);
  } catch (err) {
    showError(err);
  } finally {
    removing.value = null;
  }
}

onMounted(async () => {
  await authStore.fetchProfile();
  checked.value = true;
  if (authStore.isAdmin) await reload();
});
</script>

<style scoped>
.store-emoji {
  font-size: 2rem;
  line-height: 1;
  width: 2.5rem;
  text-align: center;
}
.store-description {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
