<template>
  <v-dialog
    v-model="internalModel"
    max-width="820px"
    scrollable
    transition="dialog-bottom-transition"
  >
    <v-card class="help-card">
      <v-card-title class="d-flex align-center pt-4 pb-3">
        <v-avatar color="primary" variant="tonal" size="44" class="mr-3">
          <span class="text-h5"><GameIcon :type="gameType" size="28px" /></span>
        </v-avatar>
        <div class="flex-grow-1 help-card-title">
          <div class="text-h6 font-weight-bold">{{ gameName }}</div>
          <div class="text-caption text-medium-emphasis">{{ $t("help.title") }}</div>
        </div>
        <v-btn icon="mdi-close" variant="text" :aria-label="$t('help.close')" @click="close" />
      </v-card-title>

      <v-tabs
        v-model="activeTab"
        class="help-tabs"
        color="primary"
        show-arrows
        density="comfortable"
      >
        <v-tab
          v-for="tab in tabs"
          :key="tab.key"
          :value="tab.key"
          :data-test="`help-tab-${tab.key}`"
        >
          <v-icon :icon="tab.icon" size="small" class="mr-1" />
          {{ tab.label }}
        </v-tab>
      </v-tabs>

      <v-divider />

      <v-card-text class="help-body">
        <!-- 表示中の章だけを描く（盤面の図解は WebGL を使うことがあるので、閉じた章の盤面は外す） -->
        <template v-for="tab in tabs" :key="tab.key">
          <section v-if="tab.key === activeTab" class="help-section">
            <!-- この部屋のルール -->
            <template v-if="tab.kind === 'room'">
              <h3 class="help-section-title">{{ $t("help.room_rules_title") }}</h3>
              <HelpMarkdown
                v-for="rule in roomRules"
                :key="rule.key"
                :source="text(gameType, `roomRules.${rule.key}`, rule.params) ?? rule.key"
                :game-type="gameType"
                :rules-version="rulesVersion"
                @term="openTerm"
              />
            </template>

            <!-- 章（tabs.<key>） -->
            <template v-else-if="tab.kind === 'section'">
              <h3 v-if="tab.title" class="help-section-title">{{ tab.title }}</h3>
              <HelpMarkdown
                :source="tab.content"
                :game-type="gameType"
                :rules-version="rulesVersion"
                @term="openTerm"
              />
            </template>

            <!-- 章を持たないゲーム: rules と description -->
            <template v-else-if="tab.kind === 'rules'">
              <HelpMarkdown
                :source="rulesText || $t('help.no_rules')"
                :game-type="gameType"
                @term="openTerm"
              />
              <p v-if="descriptionText" class="text-body-2 text-medium-emphasis mt-4">
                {{ descriptionText }}
              </p>
            </template>

            <!-- チュートリアル -->
            <template v-else-if="tab.kind === 'tutorial'">
              <div v-if="tutorialIds.length > 1" class="d-flex flex-wrap ga-2 mb-4">
                <v-chip
                  v-for="id in tutorialIds"
                  :key="id"
                  :color="id === activeTutorial ? 'primary' : undefined"
                  :variant="id === activeTutorial ? 'flat' : 'tonal'"
                  @click="activeTutorial = id"
                >
                  {{ text(gameType, `tutorials.${id}.title`) ?? id }}
                </v-chip>
              </div>
              <HelpTutorial
                :key="activeTutorial"
                :game-type="gameType"
                :rules-version="rulesVersion"
                :tutorial-id="activeTutorial"
                @term="openTerm"
              />
            </template>

            <!-- 用語集 -->
            <GlossaryPanel
              v-else-if="tab.kind === 'glossary'"
              :game-type="gameType"
              :rules-version="rulesVersion"
              :focus-term="focusTerm"
            />
          </section>
        </template>
      </v-card-text>

      <v-divider />

      <v-card-actions class="pa-3">
        <v-spacer />
        <v-btn color="primary" variant="flat" @click="close">{{ $t("help.ok") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
// ゲームのヘルプ。章（tabs）に加えて、この部屋のルール（roomRules。対局画面で state を渡したとき）・
// チュートリアル・用語集を出す。文言は拡張機能の messages、局面は ui.help（@engine/sdk/ui/help）
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { BaseGameState } from "@engine/sdk";
import GameIcon from "@/components/GameIcon.vue";
import GlossaryPanel from "@/components/help/GlossaryPanel.vue";
import HelpMarkdown from "@/components/help/HelpMarkdown";
import HelpTutorial from "@/components/help/HelpTutorial.vue";
import { helpDefinition, roomRulesFor, useHelpMessages } from "@/help/helpMessages";

const props = defineProps<{
  modelValue: boolean;
  gameType: string;
  /** 部屋のルールの版（作成済みの部屋。図解・チュートリアルをその版のルールで動かす） */
  rulesVersion?: string;
  /** 対局中の状態（閲覧者視点でマスク済み）。渡すと「この部屋のルール」を出す */
  state?: BaseGameState | null;
}>();
const emit = defineEmits<{ (e: "update:modelValue", value: boolean): void }>();

const { t } = useI18n();
const { text, record, glossary } = useHelpMessages();

const internalModel = computed({
  get: () => props.modelValue,
  set: (value) => emit("update:modelValue", value),
});
const close = () => (internalModel.value = false);

type Tab =
  | { key: string; kind: "room" | "rules" | "tutorial" | "glossary"; label: string; icon: string }
  | {
      key: string;
      kind: "section";
      label: string;
      icon: string;
      title?: string;
      content: string;
    };

const help = computed(() => helpDefinition(props.gameType, props.rulesVersion)?.help);
const gameName = computed(() => text(props.gameType, "name") ?? props.gameType);
const rulesText = computed(() => text(props.gameType, "rules"));
const descriptionText = computed(() => text(props.gameType, "description"));
const roomRules = computed(() => roomRulesFor(help.value, props.state));
const tutorialIds = computed(() => Object.keys(help.value?.tutorials ?? {}));

/** 章のキーからアイコンを推測する（ui.help.icons で指定が無いとき） */
function guessIcon(key: string): string {
  if (key.includes("summary")) return "mdi-information-outline";
  if (key.includes("rule")) return "mdi-book-open-variant";
  if (key.includes("win") || key.includes("goal")) return "mdi-trophy-outline";
  if (key.includes("piece")) return "mdi-chess-knight";
  if (key.includes("rank") || key.includes("hand")) return "mdi-format-list-numbered";
  if (key.includes("tip") || key.includes("strategy")) return "mdi-lightbulb-on-outline";
  if (key.includes("special") || key.includes("phase")) return "mdi-star-outline";
  if (key.includes("card")) return "mdi-cards-outline";
  return "mdi-help-circle-outline";
}

const tabs = computed((): Tab[] => {
  const out: Tab[] = [];
  if (roomRules.value.length > 0) {
    out.push({ key: "__room", kind: "room", label: t("help.room_rules"), icon: "mdi-cog-outline" });
  }
  const sections = Object.entries(record(props.gameType, "tabs"));
  for (const [key, value] of sections) {
    const v = (value ?? {}) as { label?: unknown; title?: unknown; content?: unknown };
    out.push({
      key,
      kind: "section",
      label: typeof v.label === "string" ? v.label : key,
      title: typeof v.title === "string" ? v.title : undefined,
      content: typeof v.content === "string" ? v.content : "",
      icon: help.value?.icons?.[key] ?? guessIcon(key),
    });
  }
  if (sections.length === 0) {
    out.push({
      key: "__rules",
      kind: "rules",
      label: t("help.how_to_play"),
      icon: "mdi-book-open-variant",
    });
  }
  if (tutorialIds.value.length > 0) {
    out.push({
      key: "__tutorial",
      kind: "tutorial",
      label: t("help.tutorial.tab"),
      icon: "mdi-school-outline",
    });
  }
  if (glossary(props.gameType).length > 0) {
    out.push({
      key: "__glossary",
      kind: "glossary",
      label: t("help.glossary"),
      icon: "mdi-book-alphabet",
    });
  }
  return out;
});

const activeTab = ref<string>("");
const activeTutorial = ref("");
const focusTerm = ref<string | undefined>();

function openTerm(id: string) {
  focusTerm.value = undefined;
  activeTab.value = "__glossary";
  // 同じ用語をもう一度開いても GlossaryPanel の watch が走るように、一度外してから入れる
  queueMicrotask(() => (focusTerm.value = id));
}

// 開くたびに最初の章から（この部屋のルールがあればそれ）
watch(
  () => [props.modelValue, props.gameType] as const,
  ([open]) => {
    if (!open) return;
    activeTab.value = tabs.value[0]?.key ?? "";
    activeTutorial.value = tutorialIds.value[0] ?? "";
    focusTerm.value = undefined;
  },
  { immediate: true },
);
</script>

<style scoped>
.help-card {
  border-radius: 16px !important;
}
.help-card-title {
  min-width: 0;
}
/* カードは高さが決まった縦の flex なので、本文（チュートリアルの盤面・結果の表示）が伸びると
   overflow: hidden のタブまで縮められて、選択中の下線や文字が隠れる。タブは縮めず本文だけをスクロールさせる */
.help-tabs {
  flex-shrink: 0;
}
.help-body {
  padding: 20px 24px !important;
  min-height: 320px;
}
.help-section-title {
  font-size: 1.1rem;
  font-weight: 700;
  margin-bottom: 12px;
}
</style>

<style>
/* HelpMarkdown が描く要素（render 関数なので scoped にしない） */
.help-markdown {
  line-height: 1.8;
  color: rgba(var(--v-theme-on-surface), 0.9);
}
.help-markdown .help-paragraph,
.help-markdown .help-list {
  margin-bottom: 12px;
}
.help-markdown .help-list {
  padding-left: 1.4em;
}
.help-markdown .help-heading {
  font-weight: 700;
  margin: 16px 0 8px;
}
.help-markdown .help-code {
  font-family: "JetBrains Mono", monospace;
  font-size: 0.9em;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.07);
}
.help-markdown .help-term {
  color: rgb(var(--v-theme-primary));
  text-decoration: underline dotted;
  text-underline-offset: 3px;
  cursor: help;
}
.help-markdown .help-tip {
  display: flex;
  align-items: flex-start;
  padding: 10px 14px;
  margin-bottom: 12px;
  border-radius: 10px;
  background: rgba(var(--v-theme-warning), 0.1);
  border-left: 3px solid rgb(var(--v-theme-warning));
}
.help-markdown .help-table-wrap {
  overflow-x: auto;
  margin-bottom: 12px;
}
.help-markdown .help-table {
  border-collapse: collapse;
  min-width: 100%;
}
.help-markdown .help-table th,
.help-markdown .help-table td {
  padding: 6px 10px;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  text-align: left;
}
.help-markdown .help-image {
  max-width: 100%;
  border-radius: 8px;
}
.help-markdown .help-rule {
  border: none;
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  margin: 16px 0;
}
</style>
