<template>
  <v-menu>
    <template #activator="{ props }">
      <!-- On narrow screens the label is dropped so the app bar doesn't overflow -->
      <v-btn v-if="mobile" v-bind="props" variant="text" icon="mdi-translate" />
      <v-btn v-else v-bind="props" variant="text" prepend-icon="mdi-translate">
        {{ locale === "ja" ? "日本語" : "English" }}
      </v-btn>
    </template>
    <v-list>
      <v-list-item @click="setLocale('en')">
        <v-list-item-title>English</v-list-item-title>
      </v-list-item>
      <v-list-item @click="setLocale('ja')">
        <v-list-item-title>日本語</v-list-item-title>
      </v-list-item>
    </v-list>
  </v-menu>
</template>

<script setup lang="ts">
import { useDisplay } from "vuetify";
import { useI18n } from "vue-i18n";
import { useUIStore } from "@/store/ui";

const { smAndDown: mobile } = useDisplay();
const { locale } = useI18n();
const uiStore = useUIStore();

const setLocale = (lang: string) => {
  uiStore.setLocale(lang);
  locale.value = lang;
};
</script>
