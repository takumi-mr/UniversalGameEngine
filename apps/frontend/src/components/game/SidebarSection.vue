<!--
  対局画面の右の欄の、折りたためる 1 項目。見出しを押すと開閉し、開閉は見る人ごとに覚える（useRememberedOpen）。
  閉じているときは見出しの横に badge（人数など）を出せる
-->
<template>
  <section class="sidebar-section" :class="{ open }" :data-test="`sidebar-section-${storageKey}`">
    <button
      type="button"
      class="section-header"
      :aria-expanded="open"
      :aria-controls="bodyId"
      :data-test="`sidebar-toggle-${storageKey}`"
      @click="open = !open"
    >
      <span class="section-title">{{ title }}</span>
      <span v-if="badge !== undefined && badge !== ''" class="section-badge">{{ badge }}</span>
      <v-spacer />
      <v-icon :icon="open ? 'mdi-chevron-up' : 'mdi-chevron-down'" size="small" />
    </button>
    <v-expand-transition>
      <div v-show="open" :id="bodyId" class="section-body">
        <slot />
      </div>
    </v-expand-transition>
  </section>
</template>

<script setup lang="ts">
import { useRememberedOpen } from "@/composables/useRememberedOpen";

const props = withDefaults(
  defineProps<{
    title: string;
    /** 開閉を覚えるキー（欄ごとに一意） */
    storageKey: string;
    defaultOpen?: boolean;
    /** 見出しの横に出す小さな値（人数など） */
    badge?: string | number;
  }>(),
  { defaultOpen: true, badge: undefined },
);

const open = useRememberedOpen(`sidebar.${props.storageKey}`, props.defaultOpen);
const bodyId = `sidebar-section-${props.storageKey}`;
</script>

<style scoped>
.sidebar-section {
  flex-shrink: 0;
  background: rgba(var(--v-theme-surface), 0.6);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 12px;
}
.section-header {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 12px 16px;
  border: none;
  background: transparent;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
  border-radius: 12px;
}
.section-header:hover {
  background: rgba(var(--v-theme-on-surface), 0.04);
}
.section-title {
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 1px;
  opacity: 0.6;
  font-weight: 700;
}
.section-badge {
  font-size: 0.7rem;
  font-weight: 700;
  padding: 0 6px;
  border-radius: 50px;
  background: rgba(var(--v-theme-on-surface), 0.08);
}
.section-body {
  padding: 0 16px 16px;
}
</style>
