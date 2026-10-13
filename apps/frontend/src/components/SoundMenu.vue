<template>
  <v-menu :close-on-content-click="false" offset-y>
    <template #activator="{ props: activator }">
      <v-btn icon v-bind="activator" :title="$t('common.sound.title')">
        <v-icon>{{ soundStore.muted ? "mdi-volume-off" : "mdi-volume-high" }}</v-icon>
      </v-btn>
    </template>
    <v-card min-width="260" class="pa-4">
      <SoundSettings />
    </v-card>
  </v-menu>
</template>

<script setup lang="ts">
import SoundSettings from "@/components/SoundSettings.vue";
import { useSoundStore } from "@/store/sound";

// 効果音・BGM の音量とミュート（中身は設定画面と共有の SoundSettings）
const soundStore = useSoundStore();
</script>
