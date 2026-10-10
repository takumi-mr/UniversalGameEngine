<template>
  <v-app>
    <!-- Top App Bar in Game -->
    <v-app-bar flat border="none" color="surface" density="compact">
      <v-btn icon="mdi-chevron-left" variant="text" @click="back" />
      <v-app-bar-title class="text-subtitle-1 font-weight-bold">
        <GameIcon :type="gameType" /> {{ $t(`games.${gameType}.name`) }}
        <!-- 部屋 ID は盤面の上にも出すので、狭い画面ではタイトルから外す -->
        <span class="d-none d-md-inline">— Room: {{ roomId }}</span>
      </v-app-bar-title>
      <v-spacer />

      <!-- Sound / Theme -->
      <SoundMenu class="mr-sm-1" />
      <ThemeSwitcher class="mr-sm-2" />
      <DevModeToggle class="mr-sm-2" />

      <v-menu>
        <template #activator="{ props }">
          <!-- 狭い画面では言語名を出さずアイコンだけにする -->
          <v-btn v-if="xs" v-bind="props" variant="text" icon="mdi-translate" />
          <v-btn v-else v-bind="props" variant="text" prepend-icon="mdi-translate">
            {{ $i18n.locale === "ja" ? "日本語" : "English" }}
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

      <v-btn
        icon="mdi-help-circle-outline"
        variant="text"
        class="mr-sm-2"
        @click="showHelp = true"
      />

      <div class="px-4 text-caption text-medium-emphasis d-none d-sm-flex align-center">
        <v-icon icon="mdi-account-circle" class="mr-2" />
        <strong>{{ username }}</strong>
      </div>
      <v-btn icon="mdi-logout" color="error" variant="text" size="small" @click="logout" />
    </v-app-bar>

    <v-main class="fill-height">
      <!-- Main Game View -->
      <GenericGameView
        v-model:help-open="showHelp"
        :game-type="gameType"
        :game-emoji="gameInfo?.emoji ?? '🎮'"
        :game-name="gameInfo?.name ?? gameType"
        :auth-token="authToken"
        :room-id="roomId"
        :spectate="spectate"
        :join-seed="joinSeed"
        @back="back"
      />
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import GenericGameView from "@/components/GenericGameView.vue";
import ThemeSwitcher from "@/components/ThemeSwitcher.vue";
import SoundMenu from "@/components/SoundMenu.vue";
import DevModeToggle from "@/components/DevModeToggle.vue";
import GameIcon from "@/components/GameIcon.vue";
import { getGameCatalogEntry } from "@/games/registry";

import { useAuthStore } from "@/store/auth";
import { useGameStore } from "@/store/game";
import { useUIStore } from "@/store/ui";
import { useI18n } from "vue-i18n";
import { useDisplay } from "vuetify";

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const gameStore = useGameStore();
const uiStore = useUIStore();

const gameType = ref(route.params.gameType as string);
const roomId = ref(route.params.roomId as string);
const spectate = ref(route.query.spectate === "true");
// Provably Fair: 参加時に自分が提出する seed（任意。RoomListView の Join ダイアログで入力）
const joinSeed = ref(typeof route.query.seed === "string" ? route.query.seed : undefined);
const authToken = computed(() => authStore.token || "");
const username = computed(() => authStore.username || "Unknown");

const showHelp = ref(false);
const { xs } = useDisplay();

const gameInfo = computed(() => getGameCatalogEntry(gameType.value));

import { onMounted } from "vue";
onMounted(() => {
  gameStore.setGame(gameType.value, roomId.value);
});

const back = () => {
  gameStore.clearGame();
  router.push("/selection");
};

const logout = () => {
  authStore.logout();
  gameStore.clearGame();
  router.push("/login");
};

const { locale } = useI18n();
const setLocale = (lang: string) => {
  uiStore.setLocale(lang);
  locale.value = lang;
};
</script>

<style scoped>
.fill-height {
  height: 100vh;
  /* スマホのアドレスバーの出し入れで下端が隠れないように、見えている高さに合わせる */
  height: 100dvh;
}
</style>
