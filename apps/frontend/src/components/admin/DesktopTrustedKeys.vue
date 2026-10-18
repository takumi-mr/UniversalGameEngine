<template>
  <!-- デスクトップ版のオフラインモード: 拡張機能に署名した鍵のうち信頼するもの（electron/main.ts）。
       信頼する鍵で署名された .ugex だけをインストールできる。足すとアプリが起動し直す -->
  <v-card class="rounded-xl pa-4 mb-6" border="none" data-testid="trusted-keys">
    <div class="text-subtitle-1 font-weight-bold mb-1">
      <v-icon icon="mdi-key-chain" class="mr-1" />{{ $t("extensionsAdmin.trusted_keys.title") }}
    </div>
    <p class="text-body-2 text-medium-emphasis mb-3">
      {{ $t("extensionsAdmin.trusted_keys.description") }}
    </p>
    <v-list v-if="keys.length > 0" density="compact" class="mb-2 bg-transparent">
      <v-list-item v-for="key in keys" :key="key.keyId" :title="key.name" data-testid="trusted-key">
        <template #subtitle>
          <span class="key-id">{{ key.keyId }}</span>
        </template>
        <template #append>
          <v-chip size="x-small" variant="tonal">
            {{ $t(`extensionsAdmin.trusted_keys.source_${key.source}`) }}
          </v-chip>
        </template>
      </v-list-item>
    </v-list>
    <p v-else class="text-body-2 mb-2" data-testid="no-trusted-keys">
      {{ $t("extensionsAdmin.trusted_keys.none") }}
    </p>
    <div class="d-flex flex-wrap align-center ga-3">
      <v-text-field
        v-model="newKey"
        :label="$t('extensionsAdmin.trusted_keys.add_label')"
        placeholder="name:base64"
        density="comfortable"
        :error-messages="error ?? undefined"
        class="flex-grow-1"
        style="min-width: 240px"
        data-testid="trusted-key-input"
      />
      <v-btn
        color="primary"
        variant="tonal"
        prepend-icon="mdi-plus"
        class="rounded-lg"
        :loading="adding"
        :disabled="!newKey.trim()"
        data-testid="trusted-key-add"
        @click="add"
      >
        {{ $t("extensionsAdmin.trusted_keys.add") }}
      </v-btn>
    </div>
    <p class="text-caption text-medium-emphasis mt-2 mb-0">
      {{ $t("extensionsAdmin.trusted_keys.restart_hint") }}
    </p>
  </v-card>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import type { TrustedKeyInfo } from "@/global";

const keys = ref<TrustedKeyInfo[]>([]);
const newKey = ref("");
const adding = ref(false);
const error = ref<string | null>(null);

onMounted(async () => {
  keys.value = (await window.electronAPI?.listTrustedKeys().catch(() => [])) ?? [];
});

async function add() {
  const api = window.electronAPI;
  if (!api) return;
  adding.value = true;
  error.value = null;
  try {
    // 成功するとアプリが起動し直す（手元のサーバーに新しい鍵を読ませる）
    const result = await api.addTrustedKey(newKey.value);
    if (!result.ok) error.value = result.error ?? "Invalid key";
  } finally {
    adding.value = false;
  }
}
</script>

<style scoped>
.key-id {
  font-family: monospace;
}
</style>
