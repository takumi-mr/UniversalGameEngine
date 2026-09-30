<!--
  盤面コンポーネント。ホスト（対局画面・リプレイ画面）が GameBoardProps を渡し、`action` イベントを受け取る。
  「自分は誰か・何ができるか」は useGameSession に任せ、ルール判定（手番・取れる数）をここに書かない。
  ホストの UI ライブラリ（Vuetify 等）や i18n には依存せず、見た目はこのファイルの中で完結させる。
-->
<template>
  <div class="nim-board">
    <p class="nim-status">
      <template v-if="state.status === 'FINISHED'">{{ state.message }}</template>
      <template v-else-if="isMyTurn">あなたの番です</template>
      <template v-else-if="isPlayer">相手の番です</template>
      <template v-else>観戦中</template>
    </p>

    <div class="nim-stones" :aria-label="`残り ${state.stones} 個`">
      <span v-for="i in state.stones" :key="i" class="nim-stone" />
    </div>

    <div v-if="isPlayer" class="nim-actions">
      <button
        v-for="n in MAX_TAKE"
        :key="n"
        type="button"
        :disabled="!can((a) => a.type === 'TAKE' && a.count === n)"
        :class="{ 'nim-hint': isHint((a) => a.type === 'TAKE' && a.count === n) }"
        @click="send({ type: 'TAKE', count: n })"
      >
        {{ n }} 個取る
      </button>
      <button
        type="button"
        class="nim-resign"
        :disabled="!isPlaying"
        @click="send({ type: 'RESIGN' })"
      >
        投了
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useGameSession, type GameBoardEmits, type GameBoardProps } from "@engine/sdk/ui";
import { MAX_TAKE, NimRuleset, type NimAction, type NimState } from "./rules";

const props = defineProps<GameBoardProps<NimState>>();
const emit = defineEmits<GameBoardEmits<NimAction>>();

// isHint: ホストが渡したおすすめの手（ヒント・ヘルプの図解）か
const { isPlayer, isPlaying, isMyTurn, can, send, isHint } = useGameSession(
  props,
  emit,
  NimRuleset,
);
</script>

<style scoped>
.nim-board {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 1rem;
}
.nim-stones {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
  max-width: 20rem;
  min-height: 2rem;
}
.nim-stone {
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 50%;
  background: #6b7280;
}
.nim-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.nim-actions button {
  padding: 0.5rem 1rem;
  border-radius: 0.5rem;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.nim-actions button:disabled {
  opacity: 0.4;
  cursor: default;
}
.nim-actions button.nim-hint {
  border-color: #f59e0b;
  box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.4);
}
</style>
