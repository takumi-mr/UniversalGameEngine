<!--
  四目並べの盤面。ホスト（対局画面・リプレイ画面）が GameBoardProps を渡し、`action` イベントを受け取る。
  「自分は誰か・どの列に置けるか」は useGameSession（合法手）に任せ、ルール判定をここに書かない。
  文言はホストの i18n（index.ts の ui.messages → games.connect_four.board.*）、見た目はこのファイルの中で完結させる。
-->
<template>
  <div class="c4">
    <p class="c4-status" :class="{ 'c4-status--mine': isMyTurn }">
      <span v-if="myRole" class="c4-disc c4-disc--small" :class="`c4-disc--${myRole}`" />
      {{ statusText }}
    </p>

    <div class="c4-board" role="grid" :aria-label="t('games.connect_four.name')">
      <button
        v-for="col in COLUMNS"
        :key="col"
        type="button"
        class="c4-column"
        :class="{ 'c4-column--playable': canDrop(col - 1) }"
        :disabled="!canDrop(col - 1)"
        :aria-label="`column ${col}`"
        :data-col="col - 1"
        @click="drop(col - 1)"
      >
        <span
          v-for="row in ROWS"
          :key="row"
          class="c4-cell"
          :class="{
            'c4-cell--last': isLast(row - 1, col - 1),
            'c4-cell--win': isWinning(row - 1, col - 1),
          }"
        >
          <span
            v-if="cell(row - 1, col - 1)"
            :key="`${row}-${col}-${cell(row - 1, col - 1)}`"
            class="c4-disc"
            :class="[
              `c4-disc--${cell(row - 1, col - 1)}`,
              { 'c4-disc--drop': isLast(row - 1, col - 1) },
            ]"
            :style="{ '--drop-rows': row }"
          />
          <span
            v-else-if="myRole && canDrop(col - 1) && isLanding(row - 1, col - 1)"
            class="c4-disc c4-disc--ghost"
            :class="`c4-disc--${myRole}`"
          />
        </span>
      </button>
    </div>

    <button
      v-if="isPlayer && isPlaying"
      type="button"
      class="c4-resign"
      @click="send({ type: 'RESIGN' })"
    >
      {{ t("games.connect_four.board.resign") }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useGameSession, type GameBoardEmits, type GameBoardProps } from "@takumi-mr/uge-sdk/ui";
import {
  COLUMNS,
  ConnectFourRuleset,
  ROWS,
  landingRow,
  type ConnectFourAction,
  type ConnectFourState,
} from "./rules";

const props = defineProps<GameBoardProps<ConnectFourState>>();
const emit = defineEmits<GameBoardEmits<ConnectFourAction>>();
const { t } = useI18n();

const { isPlayer, isPlaying, isMyTurn, myRole, can, send } = useGameSession(
  props,
  emit,
  ConnectFourRuleset,
);

const cell = (row: number, col: number) => props.state.board[row]?.[col] ?? null;
const isLast = (row: number, col: number) =>
  props.state.lastMove?.row === row && props.state.lastMove?.col === col;
const isWinning = (row: number, col: number) =>
  !!props.state.winner?.cells.some((c) => c.row === row && c.col === col);
const isLanding = (row: number, col: number) => landingRow(props.state.board, col) === row;

// 置けるかは合法手から判定する（手番・満杯の列はルールセットが決める）
const canDrop = (col: number) => can((a) => a.type === "DROP" && a.col === col);
const drop = (col: number) => {
  if (canDrop(col)) send({ type: "DROP", col });
};

const statusText = computed(() => {
  const state = props.state;
  if (state.status === "FINISHED") {
    const winnerSeat =
      state.winner?.seat ?? (state.resigned === "1" ? "2" : state.resigned ? "1" : undefined);
    if (!winnerSeat) return t("games.connect_four.board.draw");
    if (myRole.value) {
      return myRole.value === winnerSeat
        ? t("games.connect_four.board.you_win")
        : t("games.connect_four.board.you_lose");
    }
    return t("games.connect_four.board.winner", {
      name: state.players?.[winnerSeat] ?? winnerSeat,
    });
  }
  if (isMyTurn.value) return t("games.connect_four.board.your_turn");
  if (isPlayer.value) return t("games.connect_four.board.their_turn");
  return t("games.connect_four.board.spectating");
});
</script>

<style scoped>
.c4 {
  --c4-cell: min(11vw, 64px);
  --c4-gap: calc(var(--c4-cell) * 0.12);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  /* 上はホストが出す「あなたの番です」の表示と重ならないように空ける */
  padding: 5.5rem 1rem 1rem;
}
.c4-status {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  font-size: 1.1rem;
  font-weight: 600;
  min-height: 1.75rem;
}
.c4-status--mine {
  color: #2563eb;
}
.c4-board {
  display: flex;
  gap: var(--c4-gap);
  padding: var(--c4-gap);
  border-radius: 16px;
  background: linear-gradient(180deg, #1d4ed8, #1e40af);
  box-shadow: 0 10px 30px rgba(30, 64, 175, 0.35);
}
.c4-column {
  display: flex;
  flex-direction: column;
  gap: var(--c4-gap);
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  cursor: default;
}
.c4-column--playable {
  cursor: pointer;
}
.c4-column--playable:hover {
  background: rgba(255, 255, 255, 0.12);
}
.c4-cell {
  position: relative;
  width: var(--c4-cell);
  height: var(--c4-cell);
  border-radius: 50%;
  background: #0f172a;
  box-shadow: inset 0 4px 8px rgba(0, 0, 0, 0.45);
}
.c4-disc {
  position: absolute;
  inset: 6%;
  border-radius: 50%;
  box-shadow: inset 0 -4px 0 rgba(0, 0, 0, 0.2);
}
.c4-disc--small {
  position: static;
  display: inline-block;
  width: 1.1rem;
  height: 1.1rem;
}
.c4-disc--1 {
  background: radial-gradient(circle at 35% 35%, #f87171, #dc2626);
}
.c4-disc--2 {
  background: radial-gradient(circle at 35% 35%, #fde047, #eab308);
}
.c4-disc--ghost {
  opacity: 0;
  transition: opacity 0.15s;
}
.c4-column--playable:hover .c4-disc--ghost {
  opacity: 0.35;
}
.c4-disc--drop {
  animation: c4-drop 0.35s cubic-bezier(0.3, 0, 0.6, 1);
}
@keyframes c4-drop {
  from {
    transform: translateY(calc(var(--drop-rows) * -1 * (var(--c4-cell) + var(--c4-gap))));
  }
}
.c4-cell--last {
  box-shadow:
    inset 0 4px 8px rgba(0, 0, 0, 0.45),
    0 0 0 3px rgba(255, 255, 255, 0.7);
}
.c4-cell--win .c4-disc {
  animation: c4-win 0.8s ease-in-out infinite alternate;
}
@keyframes c4-win {
  to {
    filter: brightness(1.35);
    transform: scale(0.9);
  }
}
.c4-resign {
  padding: 0.4rem 1rem;
  border: 1px solid currentColor;
  border-radius: 0.5rem;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.7;
}
.c4-resign:hover {
  opacity: 1;
}
</style>
