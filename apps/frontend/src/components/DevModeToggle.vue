<template>
  <!-- 開発者モードの切り替え。on のときだけ対局画面に生の状態（Debug パネル）を出す -->
  <v-tooltip :text="$t(uiStore.devMode ? 'common.dev_mode.on' : 'common.dev_mode.off')">
    <template #activator="{ props }">
      <v-btn
        icon
        variant="text"
        v-bind="props"
        :color="uiStore.devMode ? 'primary' : undefined"
        :aria-pressed="uiStore.devMode"
        :aria-label="$t('common.dev_mode.label')"
        data-test="dev-mode-toggle"
        @click="uiStore.setDevMode(!uiStore.devMode)"
      >
        <v-icon>{{ uiStore.devMode ? "mdi-bug" : "mdi-bug-outline" }}</v-icon>
      </v-btn>
    </template>
  </v-tooltip>
</template>

<script setup lang="ts">
import { useUIStore } from "@/store/ui";

const uiStore = useUIStore();
</script>
