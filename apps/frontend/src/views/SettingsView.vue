<template>
  <v-app>
    <v-app-bar flat border="none" color="surface">
      <v-btn icon="mdi-arrow-left" variant="text" data-testid="back" @click="back" />
      <v-app-bar-title :class="mobile ? 'text-h6' : 'text-h5'" class="font-weight-bold">
        <v-icon icon="mdi-cog" color="primary" class="mr-2" />
        {{ $t("settings.title") }}
      </v-app-bar-title>
    </v-app-bar>

    <v-main style="height: 100vh; height: 100dvh; overflow-y: auto">
      <v-container class="pa-3 pa-sm-6" style="max-width: 760px">
        <!-- 表示 -->
        <h2 class="text-h6 font-weight-bold mb-2">{{ $t("settings.appearance") }}</h2>
        <v-card class="rounded-xl pa-4 mb-6" border="none">
          <v-select
            :model-value="uiStore.theme"
            :items="themeItems"
            :label="$t('settings.theme')"
            prepend-icon="mdi-palette"
            density="comfortable"
            class="mb-2"
            data-testid="theme"
            @update:model-value="setTheme"
          />
          <v-select
            :model-value="uiStore.locale"
            :items="localeItems"
            :label="$t('settings.language')"
            prepend-icon="mdi-translate"
            density="comfortable"
            hide-details
            data-testid="language"
            @update:model-value="setLocale"
          />
        </v-card>

        <!-- 開発者 -->
        <h2 class="text-h6 font-weight-bold mb-2">{{ $t("settings.developer") }}</h2>
        <v-card class="rounded-xl pa-4" border="none">
          <v-switch
            :model-value="uiStore.devMode"
            :label="$t('settings.dev_mode')"
            color="primary"
            inset
            hide-details
            data-testid="dev-mode"
            @update:model-value="(v) => uiStore.setDevMode(!!v)"
          />
          <div class="text-body-2 text-medium-emphasis">
            {{ $t("settings.dev_mode_desc") }}
          </div>
        </v-card>
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useDisplay, useTheme } from "vuetify";
import { THEMES, useUIStore } from "@/store/ui";

const router = useRouter();
const { locale } = useI18n();
const theme = useTheme();
const { smAndDown: mobile } = useDisplay();
const uiStore = useUIStore();

const themeItems = THEMES.map((t) => ({ title: t.name, value: t.id }));
const localeItems = [
  { title: "日本語", value: "ja" },
  { title: "English", value: "en" },
];

const setTheme = (id: string) => {
  uiStore.setTheme(id);
  theme.global.name.value = id;
};

const setLocale = (lang: string) => {
  uiStore.setLocale(lang);
  locale.value = lang;
};

const back = () => router.push("/selection");
</script>
