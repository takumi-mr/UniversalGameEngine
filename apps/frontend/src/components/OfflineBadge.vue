<template>
  <!-- オフラインモード（手元のサーバー）で遊んでいることを示す。LAN に公開しているホストでは、押すと接続先を出す -->
  <v-menu v-if="IS_OFFLINE" :close-on-content-click="false" max-width="420">
    <template #activator="{ props }">
      <v-chip
        v-bind="props"
        :color="lan ? 'success' : 'info'"
        variant="tonal"
        size="small"
        :prepend-icon="lan ? 'mdi-lan' : 'mdi-wifi-off'"
        class="mr-2"
        data-testid="offline-badge"
      >
        {{ label }}
      </v-chip>
    </template>
    <v-card class="pa-4" data-testid="offline-badge-details">
      <template v-if="LAN_URLS.length > 0">
        <div class="text-subtitle-1 font-weight-bold mb-2">{{ $t("offline.lan_title") }}</div>
        <p class="text-body-2 mb-3">{{ $t("offline.lan_desc") }}</p>
        <div
          v-for="url in LAN_URLS"
          :key="url"
          class="text-body-1 font-weight-medium mb-1 lan-url"
          data-testid="lan-url"
        >
          {{ url }}
        </div>
        <p class="text-caption text-warning mt-3">{{ $t("offline.lan_warning") }}</p>
      </template>
      <p v-else-if="IS_LAN_CLIENT" class="text-body-2">{{ $t("offline.lan_client_desc") }}</p>
      <p v-else class="text-body-2">{{ $t("auth.offline_notice") }}</p>
    </v-card>
  </v-menu>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { IS_LAN_CLIENT, IS_OFFLINE, LAN_URLS } from "@/config";

const { t } = useI18n();
const lan = LAN_URLS.length > 0 || IS_LAN_CLIENT;
const label = computed(() =>
  LAN_URLS.length > 0
    ? t("offline.lan_badge")
    : IS_LAN_CLIENT
      ? t("offline.lan_client_badge")
      : t("offline.badge"),
);
</script>

<style scoped>
.lan-url {
  font-family: monospace;
  user-select: all;
}
</style>
