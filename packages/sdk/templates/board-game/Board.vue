<!--
  盤面コンポーネント。ホスト（対局画面・リプレイ画面）が GameBoardProps を渡し、`action` イベントを受け取る。
  「駒を選ぶ → 行き先を光らせる → 動かす」は SDK の useSelectAndMove が合法手（from / to）だけから扱うので、
  どの駒が動けるか・どこへ行けるかをここに書かない。自分の駒が下に来るように、席 "2" は盤を 180° 回して描く。
-->
<template>
  <div class="breakthrough-board">
    <p class="breakthrough-status">{{ statusText }}</p>

    <div class="breakthrough-grid" :style="{ gridTemplateColumns: `repeat(${SIZE}, 1fr)` }">
      <button
        v-for="index in cells"
        :key="index"
        type="button"
        class="breakthrough-cell"
        :class="{
          'breakthrough-dark': (xOf(index) + yOf(index)) % 2 === 1,
          'breakthrough-selected': selected === index,
          'breakthrough-target': isTarget(index),
          'breakthrough-last': isLast(index),
          'breakthrough-hint': isHintCell(index),
        }"
        :aria-label="`${xOf(index)},${yOf(index)}`"
        @click="click(index)"
      >
        <span
          v-if="state.board[index]"
          class="breakthrough-piece"
          :class="`breakthrough-seat-${state.board[index]}`"
        />
      </button>
    </div>

    <button
      v-if="isPlayer"
      type="button"
      class="breakthrough-resign"
      :disabled="!isPlaying"
      @click="send({ type: 'RESIGN' })"
    >
      {{ t("games.breakthrough_template.board.resign") }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import {
  useGameSession,
  useSelectAndMove,
  type GameBoardEmits,
  type GameBoardProps,
} from "@engine/sdk/vue";
import {
  BreakthroughRuleset,
  CELLS,
  SIZE,
  xOf,
  yOf,
  type BreakthroughAction,
  type BreakthroughState,
} from "./rules";

const props = defineProps<GameBoardProps<BreakthroughState>>();
const emit = defineEmits<GameBoardEmits<BreakthroughAction>>();
const { t } = useI18n();

const { isPlayer, isPlaying, isMyTurn, myRole, legalActions, send, isHint } = useGameSession(
  props,
  emit,
  BreakthroughRuleset,
);
// 合法手の from / to から、選べる駒・行き先を決める（クリックで選択 → 送信）。from / to を持つ MOVE だけを渡す
type MoveAction = Extract<BreakthroughAction, { type: "MOVE" }>;
const moves = computed(() => legalActions.value.filter((a): a is MoveAction => a.type === "MOVE"));
const { selected, isTarget, click } = useSelectAndMove(moves, send);

const state = computed(() => props.state);
// 描く順のマス。席 "2" は 180° 回して、自分の駒が下に来るようにする（観戦者は席 "1" の向き）
const cells = computed(() => {
  const order = Array.from({ length: CELLS }, (_, i) => i);
  return myRole.value === "2" ? order.reverse() : order;
});

const isLast = (index: number) =>
  props.state.lastMove?.from === index || props.state.lastMove?.to === index;
// おすすめの手（ヒント・ヘルプの図解）の移動元と行き先を光らせる
const isHintCell = (index: number) =>
  isHint((a) => a.type === "MOVE" && (a.from === index || a.to === index));

const statusText = computed(() => {
  const s = props.state;
  if (s.status === "FINISHED") return s.message ?? "";
  if (isMyTurn.value) return t("games.breakthrough_template.board.your_turn");
  if (isPlayer.value) return t("games.breakthrough_template.board.their_turn");
  return t("games.breakthrough_template.board.spectating");
});
</script>

<style scoped>
.breakthrough-board {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 1rem;
}
.breakthrough-grid {
  display: grid;
  width: min(100%, 24rem);
  aspect-ratio: 1;
  border: 2px solid #78716c;
}
.breakthrough-cell {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: #e7e5e4;
  cursor: pointer;
}
.breakthrough-cell.breakthrough-dark {
  background: #a8a29e;
}
.breakthrough-cell.breakthrough-last {
  box-shadow: inset 0 0 0 3px rgba(59, 130, 246, 0.6);
}
.breakthrough-cell.breakthrough-selected {
  box-shadow: inset 0 0 0 4px #2563eb;
}
.breakthrough-cell.breakthrough-target::after {
  content: "";
  position: absolute;
  width: 30%;
  height: 30%;
  border-radius: 50%;
  background: rgba(37, 99, 235, 0.6);
}
.breakthrough-cell.breakthrough-hint {
  box-shadow: inset 0 0 0 4px #f59e0b;
}
.breakthrough-piece {
  width: 70%;
  height: 70%;
  border-radius: 50%;
}
.breakthrough-seat-1 {
  background: #fafaf9;
  border: 2px solid #44403c;
}
.breakthrough-seat-2 {
  background: #1c1917;
  border: 2px solid #44403c;
}
.breakthrough-resign {
  padding: 0.5rem 1rem;
  border-radius: 0.5rem;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.breakthrough-resign:disabled {
  opacity: 0.4;
  cursor: default;
}
</style>
