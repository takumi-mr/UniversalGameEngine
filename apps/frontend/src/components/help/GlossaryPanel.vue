<template>
  <div class="glossary-panel">
    <v-text-field
      v-model="query"
      :placeholder="$t('help.glossary_search')"
      prepend-inner-icon="mdi-magnify"
      variant="outlined"
      density="compact"
      hide-details
      clearable
      class="mb-4"
      data-test="glossary-search"
    />

    <div v-if="ownEntries.length === 0 && otherEntries.length === 0" class="text-medium-emphasis">
      {{ $t("help.glossary_empty") }}
    </div>

    <div
      v-for="entry in ownEntries"
      :id="anchor(entry)"
      :key="entry.id"
      class="glossary-entry"
      :class="{ focused: entry.id === focused }"
    >
      <div class="glossary-term">
        {{ entry.term }}
        <span v-if="entry.reading" class="glossary-reading">{{ entry.reading }}</span>
      </div>
      <HelpMarkdown
        :source="entry.body"
        :game-type="gameType"
        :rules-version="rulesVersion"
        @term="focus"
      />
    </div>

    <template v-if="otherEntries.length > 0">
      <div class="text-overline mt-4 mb-2">{{ $t("help.glossary_other_games") }}</div>
      <div
        v-for="entry in otherEntries"
        :key="`${entry.gameType}:${entry.id}`"
        class="glossary-entry"
      >
        <div class="glossary-term">
          {{ entry.term }}
          <span v-if="entry.reading" class="glossary-reading">{{ entry.reading }}</span>
          <v-chip size="x-small" variant="tonal" class="ml-2">
            {{ $t(`games.${entry.gameType}.name`) }}
          </v-chip>
        </div>
        <HelpMarkdown :source="entry.body" :game-type="entry.gameType" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
// 用語集。このゲームの用語を並べ、検索するとほかのゲームの用語も探す（同じ言葉がゲームで違う意味のことがある）
import { computed, nextTick, ref, watch } from "vue";
import HelpMarkdown from "@/components/help/HelpMarkdown";
import { listGameUIs } from "@/games/registry";
import { useHelpMessages, type GlossaryEntry } from "@/help/helpMessages";

const props = defineProps<{ gameType: string; rulesVersion?: string; focusTerm?: string }>();

const { glossary } = useHelpMessages();
const query = ref<string | null>("");
const focused = ref<string | undefined>(props.focusTerm);

const normalize = (s: string) => s.normalize("NFKC").toLowerCase();
const matches = (entry: GlossaryEntry, q: string) =>
  [entry.term, entry.reading ?? "", entry.body, entry.id].some((s) => normalize(s).includes(q));

const q = computed(() => normalize((query.value ?? "").trim()));
const ownEntries = computed(() =>
  glossary(props.gameType).filter((e) => !q.value || matches(e, q.value)),
);
const otherEntries = computed(() => {
  if (!q.value) return [];
  return Object.keys(listGameUIs())
    .filter((type) => type !== props.gameType)
    .flatMap((type) => glossary(type))
    .filter((e) => matches(e, q.value))
    .slice(0, 20);
});

const anchor = (entry: GlossaryEntry) => `glossary-${entry.gameType}-${entry.id}`;

function focus(id: string) {
  query.value = "";
  focused.value = id;
  void nextTick(() =>
    document
      .getElementById(`glossary-${props.gameType}-${id}`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" }),
  );
}

watch(
  () => props.focusTerm,
  (id) => {
    if (id) focus(id);
  },
  { immediate: true },
);
</script>

<style scoped>
.glossary-entry {
  padding: 12px 14px;
  border-radius: 10px;
  margin-bottom: 8px;
  background: rgba(var(--v-theme-on-surface), 0.03);
  transition: background 0.3s;
}
.glossary-entry.focused {
  background: rgba(var(--v-theme-primary), 0.12);
}
.glossary-term {
  font-weight: 700;
  margin-bottom: 4px;
}
.glossary-reading {
  font-weight: 400;
  font-size: 0.8rem;
  opacity: 0.7;
  margin-left: 6px;
}
</style>
