<template>
  <img
    v-if="iconUrl && !failed"
    :src="iconUrl"
    :alt="alt"
    class="game-icon-img"
    :style="{ width: size, height: size }"
    data-testid="game-icon-img"
    @error="failed = true"
  />
  <span v-else class="game-icon-emoji" data-testid="game-icon-emoji">{{ emoji }}</span>
</template>

<script setup lang="ts">
// ゲームのアイコン。拡張機能の ui.icon（画像）があればそれを、無い・読み込めなければ GameDefinition.emoji を出す。
// emoji は親の文字サイズで出るので、size は親の文字サイズに合わせて指定する（既定 1em）
import { computed, ref, watch } from "vue";
import { getGameCatalogEntry } from "@/games/registry";
import { useGameImage } from "@/games/gameImages";

const props = withDefaults(defineProps<{ type: string; size?: string }>(), { size: "1em" });

const entry = computed(() => getGameCatalogEntry(props.type.toLowerCase()));
const emoji = computed(() => entry.value?.emoji || "🎮");
const alt = computed(() => entry.value?.name ?? props.type);
const iconUrl = useGameImage(() => entry.value?.icon);

const failed = ref(false);
watch(iconUrl, () => {
  failed.value = false;
});
</script>

<style scoped>
.game-icon-img {
  display: inline-block;
  object-fit: contain;
  vertical-align: middle;
}
</style>
