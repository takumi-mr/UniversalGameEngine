<template>
  <div class="pg-help" data-testid="help-preview">
    <nav class="pg-row pg-help-nav">
      <button
        v-for="item in sections"
        :key="item.id"
        type="button"
        class="pg-tab"
        :class="{ 'pg-tab--on': section === item.id }"
        :data-testid="`help-section-${item.id}`"
        @click="section = item.id"
      >
        {{ item.label }}
      </button>
    </nav>

    <!-- 章（tabs） -->
    <template v-if="section.startsWith('tab:')">
      <template v-for="(tab, id) in chapters" :key="id">
        <article v-if="section === `tab:${id}`" class="pg-help-chapter">
          <h2>{{ tab.title ?? tab.label ?? id }}</h2>
          <PgHelpMarkdown :source="tab.content ?? ''" :ext="ext" :help="help" @term="showTerm" />
        </article>
      </template>
    </template>

    <!-- 用語集 -->
    <section v-else-if="section === 'glossary'">
      <dl class="pg-glossary">
        <template v-for="entry in help.glossary()" :key="entry.id">
          <dt :id="`term-${entry.id}`" :class="{ 'pg-glossary--on': focusedTerm === entry.id }">
            {{ entry.term }}
            <small v-if="entry.reading">（{{ entry.reading }}）</small>
            <code>[[{{ entry.id }}]]</code>
          </dt>
          <dd>
            <PgHelpMarkdown :source="entry.body" :ext="ext" :help="help" @term="showTerm" />
          </dd>
        </template>
      </dl>
    </section>

    <!-- チュートリアル -->
    <section v-else-if="section === 'tutorials'">
      <PgHelpTutorial
        v-for="id in tutorialIds"
        :key="`${id}-${locale}`"
        :ext="ext"
        :help="help"
        :tutorial-id="id"
        @term="showTerm"
      />
    </section>

    <!-- 図解（本文から参照していないものも全部） -->
    <section v-else-if="section === 'diagrams'">
      <div v-for="id in diagramIds" :key="id" class="pg-help-diagram-item">
        <code>::board {{ id }}</code>
        <span v-if="!referenced.has(id)" class="pg-warn">
          {{ t("playground.help_unreferenced") }}
        </span>
        <PgHelpDiagram :ext="ext" :diagram-id="id" />
      </div>
    </section>

    <!-- 部屋のルールと拒否の理由 -->
    <section v-else-if="section === 'rules'">
      <h3>{{ t("playground.help_room_rules") }}</h3>
      <p v-if="roomRules.error" class="pg-help-missing">{{ roomRules.error }}</p>
      <ul v-else>
        <li v-for="(rule, i) in roomRules.items" :key="i">
          <PgHelpMarkdown
            :source="help.text(`roomRules.${rule.key}`, rule.params) ?? `roomRules.${rule.key}`"
            :ext="ext"
            :help="help"
          />
        </li>
        <li v-if="roomRules.items.length === 0" class="pg-note">—</li>
      </ul>
      <h3>{{ t("playground.help_rejections") }}</h3>
      <dl class="pg-glossary">
        <template v-for="(message, code) in rejections" :key="code">
          <dt>
            <code>{{ code }}</code>
          </dt>
          <dd>{{ message }}</dd>
        </template>
      </dl>
    </section>
  </div>
</template>

<script setup lang="ts">
// ヘルプのプレビュー。ホストの「ルール」ダイアログと同じ文言・同じ部品（構文木・図解の局面・TutorialRunner）で、
// 章・用語集・チュートリアル（実際に遊べる）・図解・部屋のルール・拒否の理由を確かめる。
// 参照先の無い [[用語]] や ::board は赤く、本文から参照していない図解には印を出す
import { computed, nextTick, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { BaseGameState, MessageParams } from "@engine/sdk";
import type { AnyGameExtension } from "@engine/sdk/ui";
import { parseHelpMarkdown, type HelpBlock } from "@engine/sdk/ui/helpMarkdown";
import PgHelpDiagram from "@engine/extension-builder/playground/help/PgHelpDiagram.vue";
import PgHelpMarkdown from "@engine/extension-builder/playground/help/PgHelpMarkdown";
import PgHelpTutorial from "@engine/extension-builder/playground/help/PgHelpTutorial.vue";
import { helpTextOf } from "@engine/extension-builder/playground/help/helpText";

const props = defineProps<{ ext: AnyGameExtension; locale: string; state: BaseGameState | null }>();
const { t } = useI18n();

const help = computed(() => helpTextOf(props.ext, props.locale));

interface Chapter {
  label?: string;
  title?: string;
  content?: string;
}
const chapters = computed(() => help.value.record("tabs") as Record<string, Chapter>);
const tutorialIds = computed(() => Object.keys(props.ext.ui?.help?.tutorials ?? {}));
const diagramIds = computed(() => Object.keys(props.ext.ui?.help?.diagrams ?? {}));
const rejections = computed(() => help.value.record("rejections"));

const sections = computed(() => [
  ...Object.entries(chapters.value).map(([id, tab]) => ({
    id: `tab:${id}`,
    label: tab.label ?? id,
  })),
  { id: "glossary", label: t("playground.help_glossary") },
  { id: "tutorials", label: `${t("playground.help_tutorials")} (${tutorialIds.value.length})` },
  { id: "diagrams", label: `${t("playground.help_diagrams")} (${diagramIds.value.length})` },
  { id: "rules", label: t("playground.help_rules") },
]);
const section = ref(sections.value[0]?.id ?? "glossary");

/** 本文（章・用語・チュートリアル）から参照している図解 */
const referenced = computed(() => {
  const ids = new Set<string>();
  const visit = (source: unknown) => {
    if (typeof source !== "string") return;
    const walk = (blocks: HelpBlock[]) => {
      for (const b of blocks) if (b.type === "board") ids.add(b.id);
    };
    walk(parseHelpMarkdown(source));
  };
  for (const tab of Object.values(chapters.value)) visit(tab.content);
  for (const entry of help.value.glossary()) visit(entry.body);
  const tutorials = help.value.record("tutorials");
  for (const tut of Object.values(tutorials)) {
    const steps = (tut as { steps?: Record<string, unknown> }).steps ?? {};
    for (const step of Object.values(steps)) visit(step);
  }
  return ids;
});

/** この対局の状態から作る「この部屋のルール」（ui.help.roomRules） */
const roomRules = computed(
  (): { items: { key: string; params?: MessageParams }[]; error?: string } => {
    const make = props.ext.ui?.help?.roomRules;
    if (!make || !props.state) return { items: [] };
    try {
      return { items: make(props.state) };
    } catch (err) {
      return { items: [], error: err instanceof Error ? err.message : String(err) };
    }
  },
);

const focusedTerm = ref<string | null>(null);
async function showTerm(id: string) {
  focusedTerm.value = id;
  section.value = "glossary";
  await nextTick();
  document.getElementById(`term-${id}`)?.scrollIntoView({ block: "center" });
}
</script>

<style>
/* 番号・記号が左にはみ出して切れないように余白を取る */
.pg-help-markdown ol,
.pg-help-markdown ul {
  padding-left: 1.75rem;
}
.pg-help-markdown table,
.pg-help-table {
  border-collapse: collapse;
}
.pg-help-table th,
.pg-help-table td {
  border: 1px solid rgba(127, 127, 127, 0.4);
  padding: 0.2rem 0.5rem;
}
.pg-help-tip {
  margin: 0.5rem 0;
  padding: 0.5rem 0.75rem;
  border-radius: 6px;
  background: rgba(37, 99, 235, 0.08);
}
.pg-help-term {
  color: #2563eb;
  text-decoration: underline dotted;
  cursor: pointer;
}
.pg-help-missing {
  color: #dc2626;
  font-weight: 600;
}
.pg-help-image {
  max-width: 100%;
}
</style>

<style scoped>
.pg-help {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.pg-help-nav {
  flex-wrap: wrap;
}
.pg-help-chapter h2 {
  margin: 0 0 0.5rem;
  font-size: 1.2rem;
}
.pg-glossary dt {
  font-weight: 600;
  margin-top: 0.5rem;
}
.pg-glossary dt code {
  font-weight: 400;
  opacity: 0.6;
  margin-left: 0.5rem;
}
.pg-glossary--on {
  background: rgba(245, 158, 11, 0.2);
}
.pg-glossary dd {
  margin: 0 0 0 1rem;
}
.pg-help-diagram-item {
  margin-bottom: 1rem;
}
</style>
