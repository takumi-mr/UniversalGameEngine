<template>
  <div class="help-board" :class="{ 'read-only': readOnly }">
    <div class="help-board-inner">
      <GameBoardHost
        :game-type="gameType"
        :rules-version="rulesVersion"
        :state="state"
        :my-player-id="viewer"
        game-id="help"
        :hint="hint"
        @action="(a) => emit('action', a)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
// ヘルプの中に出すゲームの盤面（図解・チュートリアル）。対局と同じ盤面を枠の中に載せる。
// 図解（readOnly）は操作できないようにする（盤面は閲覧者を着席者として描くので、クリックできてしまうため）。
// 盤面は対局画面の大きさを前提に作られているので、対局画面に近い大きさ（高さ 760px）で描いてから縮めて枠に収める
// （transform はレイアウトに影響しないので、canvas の盤面も DOM の盤面も同じように縮み、クリック位置もずれない）
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import GameBoardHost from "@/components/game/GameBoardHost.vue";

defineProps<{
  gameType: string;
  rulesVersion?: string;
  state: BaseGameState;
  viewer: string;
  hint?: BaseGameAction;
  readOnly?: boolean;
}>();
const emit = defineEmits<{ (e: "action", action: BaseGameAction): void }>();
</script>

<style scoped>
.help-board {
  /* 枠の高さ / 描く高さ（数独のように盤の下に操作パネルがある盤面も収まる高さで描く） */
  --help-board-scale: 0.56;
  position: relative;
  height: calc(760px * var(--help-board-scale));
  border-radius: 12px;
  overflow: hidden;
  background: rgba(var(--v-theme-on-surface), 0.04);
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}
.help-board-inner {
  width: calc(100% / var(--help-board-scale));
  height: 760px;
  transform: scale(var(--help-board-scale));
  transform-origin: 0 0;
}
.help-board.read-only {
  pointer-events: none;
}
</style>
