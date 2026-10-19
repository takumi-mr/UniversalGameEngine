<!--
  盤面コンポーネント。ホスト（対局画面・リプレイ画面）が GameBoardProps を渡し、`action` イベントを受け取る。
  「自分は誰か・何ができるか」は useGameSession に任せ、ルール判定（手番・取れる数）をここに書かない。
  文言はホストの vue-i18n で読む（index.ts の ui.messages の board.* が games.<type>.board.* になる）。
  見た目（CSS）はこのファイルの中で完結させる（ホストの UI ライブラリに頼らなくてよい）。
-->
<template>
  <div class="nim-board">
    <p class="nim-status">
      <template v-if="state.status === 'FINISHED'">{{ state.message }}</template>
      <template v-else-if="isMyTurn">{{ t("games.nim_template.board.your_turn") }}</template>
      <template v-else-if="isPlayer">{{ t("games.nim_template.board.their_turn") }}</template>
      <template v-else>{{ t("games.nim_template.board.spectating") }}</template>
    </p>

    <div
      class="nim-stones"
      :aria-label="t('games.nim_template.board.stones_left', { n: state.stones })"
    >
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
        {{ t("games.nim_template.board.take", { n }) }}
      </button>
      <button
        type="button"
        class="nim-resign"
        :disabled="!isPlaying"
        @click="send({ type: 'RESIGN' })"
      >
        {{ t("games.nim_template.board.resign") }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useGameSession, type GameBoardEmits, type GameBoardProps } from "@engine/sdk/vue";
import { MAX_TAKE, NimRuleset, type NimAction, type NimState } from "./rules";

const props = defineProps<GameBoardProps<NimState>>();
const emit = defineEmits<GameBoardEmits<NimAction>>();
// ホストの i18n（vue-i18n はホストが渡す共有モジュール。バンドルには入らない）
const { t } = useI18n();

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
