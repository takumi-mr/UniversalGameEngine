<template>
  <v-snackbar
    v-model="visible"
    location="top right"
    :timeout="8000"
    color="primary"
    data-testid="turn-notification-bar"
  >
    {{ message }}
    <template #actions>
      <v-btn variant="text" data-testid="turn-notification-open" @click="openLatest">
        {{ $t("common.async_play.open") }}
      </v-btn>
    </template>
  </v-snackbar>
</template>

<script setup lang="ts">
// 非同期対局の通知（手番が回ってきた / 対局が終わった）を画面の上に出す。通知の受信は App.vue
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { latestNotice, noticeCount } from "@/asyncPlay/useTurnNotifications";

const { t } = useI18n();
const router = useRouter();
const visible = ref(false);

watch(noticeCount, () => {
  if (latestNotice.value) visible.value = true;
});

const message = computed(() => {
  const notice = latestNotice.value;
  if (!notice) return "";
  const game = t(`games.${notice.gameType}.name`);
  return notice.kind === "finished"
    ? t("common.async_play.notify_finished", { game })
    : t("common.async_play.notify_turn", { game });
});

const openLatest = () => {
  const notice = latestNotice.value;
  visible.value = false;
  if (notice) void router.push(`/game/${notice.gameType}/${notice.gameId}`);
};
</script>
