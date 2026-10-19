<template>
  <div v-if="prngConfig" class="pf-panel" :class="{ embedded }">
    <div v-if="!embedded" class="pf-title">🔒 {{ $t("common.provably_fair.title") }}</div>

    <div class="pf-row">
      <span class="pf-label">{{ $t("common.provably_fair.server_hash") }}</span>
      <span class="pf-value" :title="prngConfig.serverSeedHash">{{
        shorten(prngConfig.serverSeedHash)
      }}</span>
    </div>

    <div class="pf-row">
      <span class="pf-label">{{ $t("common.provably_fair.client_seed") }}</span>
      <span v-if="prngConfig.clientSeed" class="pf-value" :title="prngConfig.clientSeed">{{
        shorten(prngConfig.clientSeed)
      }}</span>
      <span v-else class="pf-placeholder">{{ $t("common.provably_fair.not_finalized") }}</span>
    </div>

    <details class="pf-details">
      <summary>{{ $t("common.provably_fair.contributions") }}</summary>
      <div v-if="contributionEntries.length === 0" class="pf-placeholder">
        {{ $t("common.provably_fair.no_contributions") }}
      </div>
      <div v-for="[pid, seed] in contributionEntries" :key="pid" class="pf-row">
        <span class="pf-label">{{ pid }}</span>
        <span class="pf-value" :title="seed">{{ shorten(seed) }}</span>
      </div>
    </details>

    <div v-if="state.status === 'FINISHED'" class="pf-verify">
      <div v-if="verifyLoading" class="pf-placeholder">
        {{ $t("common.provably_fair.verifying") }}
      </div>
      <template v-else-if="finalServerSeed">
        <div class="pf-row">
          <span class="pf-label">{{ $t("common.provably_fair.final_seed") }}</span>
          <span class="pf-value" :title="finalServerSeed">{{ shorten(finalServerSeed) }}</span>
        </div>
        <div class="pf-result" :class="verifyResult ? 'ok' : 'ng'" data-testid="pf-verify-result">
          {{
            verifyResult ? $t("common.provably_fair.verified") : $t("common.provably_fair.mismatch")
          }}
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { BaseGameState, BaseGameAction, GameRecord } from "@engine/sdk";
import { sha256 } from "@engine/shared/utils/crypto";
import { API_BASE_URL } from "@/config";

const props = defineProps<{
  state: BaseGameState;
  roomId: string;
  authToken: string;
  /** 折りたためる欄（SidebarSection）の中に置く。枠と見出しを出さない（欄の見出しが代わる） */
  embedded?: boolean;
}>();

const prngConfig = computed(() => props.state.prngConfig);
const contributionEntries = computed(() => Object.entries(prngConfig.value?.contributions ?? {}));

const finalServerSeed = ref<string | undefined>(undefined);
const verifyResult = ref(false);
const verifyLoading = ref(false);

// 長い16進文字列はそのまま出すと折り返して見づらいので省略表示（title属性で全体を見せる）
const shorten = (v: string) => (v.length > 16 ? `${v.slice(0, 8)}…${v.slice(-6)}` : v);

// 終局直後は Replay 記録の追記がまだ終わっていないことがあるので、404 の間は数回だけ再試行する
const fetchFinalSeed = async (attemptsLeft = 5): Promise<void> => {
  try {
    const response = await fetch(`${API_BASE_URL}/replays/${props.roomId}`, {
      headers: { Authorization: `Bearer ${props.authToken}` },
    });
    if (response.status === 404 && attemptsLeft > 0) {
      setTimeout(() => fetchFinalSeed(attemptsLeft - 1), 1500);
      return;
    }
    if (!response.ok) return;
    const record: GameRecord<BaseGameState, BaseGameAction> = await response.json();
    if (record.finalServerSeed) {
      finalServerSeed.value = record.finalServerSeed;
      // サーバーが対局開始時にコミットした serverSeedHash と、終局後に開示された finalServerSeed の
      // ハッシュがブラウザ上で一致することを確認する（サーバーが後出しで serverSeed をすり替えていない証明）
      verifyResult.value = sha256(record.finalServerSeed) === record.serverSeedHash;
    }
  } catch (err) {
    console.error("[ProvablyFairPanel] Failed to fetch replay record:", err);
  } finally {
    verifyLoading.value = false;
  }
};

watch(
  () => props.state.status,
  (status) => {
    if (status !== "FINISHED" || finalServerSeed.value) return;
    verifyLoading.value = true;
    fetchFinalSeed();
  },
  { immediate: true },
);
</script>

<style scoped>
.pf-panel {
  background: rgba(var(--v-theme-surface), 0.6);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 12px;
  padding: 16px;
}
.pf-panel.embedded {
  background: none;
  border: none;
  border-radius: 0;
  padding: 0;
}
.pf-title {
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 1px;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.6;
  margin-bottom: 12px;
  font-weight: 700;
}
.pf-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 0.78rem;
  padding: 4px 0;
}
.pf-label {
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.8;
  font-weight: 600;
  white-space: nowrap;
}
.pf-value {
  font-family: "JetBrains Mono", monospace;
  font-size: 0.7rem;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.85;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pf-placeholder {
  font-size: 0.72rem;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.5;
  font-style: italic;
}
.pf-details summary {
  cursor: pointer;
  font-size: 0.75rem;
  color: rgb(var(--v-theme-on-surface));
  opacity: 0.7;
  user-select: none;
  margin: 6px 0;
}
.pf-verify {
  margin-top: 8px;
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  padding-top: 8px;
}
.pf-result {
  margin-top: 4px;
  font-size: 0.78rem;
  font-weight: 700;
  border-radius: 6px;
  padding: 4px 8px;
  text-align: center;
}
.pf-result.ok {
  background: rgba(var(--v-theme-success), 0.15);
  color: rgb(var(--v-theme-success));
}
.pf-result.ng {
  background: rgba(var(--v-theme-error), 0.15);
  color: rgb(var(--v-theme-error));
}
</style>
