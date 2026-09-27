<template>
  <div v-if="url && !failed" class="game-card-bg" aria-hidden="true" data-testid="game-card-bg">
    <img :src="url" alt="" @error="failed = true" />
  </div>
</template>

<script setup lang="ts">
// ゲーム選択画面のカードの背景画像（拡張機能の ui.background）。カードいっぱいに敷き、文字を読めるよう暗いグラデーションを重ねる。
// 親（カード）は position: relative にして、中身をこれより前面（z-index）に置く
import { ref, watch } from "vue";
import type { GameImage } from "@engine/sdk/ui";
import { useGameImage } from "@/games/gameImages";

const props = defineProps<{ image: GameImage }>();

const url = useGameImage(() => props.image);
const failed = ref(false);
watch(url, () => {
  failed.value = false;
});
</script>

<style scoped>
.game-card-bg {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.game-card-bg img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.4s ease;
}

.game-card-bg::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(to bottom, rgba(0, 0, 0, 0.25) 0%, rgba(0, 0, 0, 0.75) 100%);
}
</style>
