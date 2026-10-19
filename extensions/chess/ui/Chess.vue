<template>
  <div v-if="state" class="chess">
    <ChessBoard3D
      class="board-layer"
      :board="state.board"
      :viewer="viewer"
      :selected="selected"
      :targets="targets"
      :hint="hintView"
      :check="checkSquare"
      :compact="gameId === 'help'"
      @cell="onSquareClick"
    />

    <div v-if="pending" class="promotion-overlay" data-test="promotion">
      <div class="promotion-modal">
        <h3>{{ t("ui.promotion_title") }}</h3>
        <div class="promotion-options">
          <button
            v-for="option in pending"
            :key="option.promotion"
            :data-promotion="option.promotion"
            @click="choosePromotion(option)"
          >
            <span class="piece-icon">{{ pieceChar((option.promotion ?? 0) * state.turn) }}</span>
            {{ PROMOTION_NAMES[option.promotion ?? 0] }}
          </button>
        </div>
        <button class="cancel-btn" data-test="promotion-cancel" @click="cancelPromotion()">
          {{ $t("common.cancel") }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// チェスの画面。盤は 3D（ChessBoard3D）。駒を選ぶ → 行けるマス → （昇格なら）駒種の選択は
// すべて合法手から決める（useSelectAndMove）
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import ChessBoard3D from "@engine/ext-chess/ui/ChessBoard3D.vue";
import { ChessRuleset, isInCheck, PIECES } from "@engine/ext-chess/rules/ChessRuleset";
import type { ChessState, ChessAction } from "@engine/ext-chess/rules/ChessRuleset";
import type { ChessSide } from "@engine/ext-chess/ui/three/Chess3DUI";
import { useGameSession, useSelectAndMove } from "@engine/sdk/vue";

const props = defineProps<{
  state: ChessState;
  myPlayerId?: string;
  gameId?: string;
  /** おすすめの手（ヒント・ヘルプの図解・チュートリアル）。動かす駒と行き先を光らせる */
  hint?: ChessAction;
}>();

const emit = defineEmits<{ (e: "action", action: ChessAction): void }>();

const { legalActions, send, hint, myRole } = useGameSession(props, emit, ChessRuleset);
const {
  selected,
  pending,
  isTarget,
  click: onSquareClick,
  choose: choosePromotion,
  cancel: cancelPromotion,
} = useSelectAndMove(legalActions, send);

const { t: rawT } = useI18n();
const t = (key: string) => rawT(`games.chess.${key}`);

/** 黒で指す人は黒の側から見る（観戦者は白の側から） */
const viewer = computed<ChessSide>(() => (myRole.value === "-1" ? -1 : 1));

const targets = computed(() => {
  const out: number[] = [];
  for (let i = 0; i < 64; i++) if (isTarget(i)) out.push(i);
  return out;
});

const hintView = computed(() => {
  const h = hint.value;
  return h?.type === "MOVE" ? { from: h.from, to: h.to } : null;
});

/** 手番の側のキングがチェックされていれば、そのマス */
const checkSquare = computed(() => {
  const s = props.state;
  if (s.status !== "PLAYING" || !isInCheck(s.board, s.turn)) return null;
  return s.board.indexOf(PIECES.K * s.turn);
});

const PIECE_CHARS: Record<number, string> = {
  2: "♘",
  3: "♗",
  4: "♖",
  5: "♕",
  [-2]: "♞",
  [-3]: "♝",
  [-4]: "♜",
  [-5]: "♛",
};
const pieceChar = (val: number) => PIECE_CHARS[val] ?? "";

const PROMOTION_NAMES: Record<number, string> = {
  5: "Queen",
  4: "Rook",
  3: "Bishop",
  2: "Knight",
};
</script>

<style scoped>
.chess {
  width: 100%;
  height: 100%;
  position: relative;
  background: #050505;
}

.board-layer {
  position: absolute;
  inset: 0;
}

.promotion-overlay {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 20;
}

.promotion-modal {
  background: rgba(30, 41, 59, 0.96);
  color: white;
  padding: 24px;
  border-radius: 16px;
  text-align: center;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6);
}

.promotion-modal h3 {
  margin: 0 0 16px;
}

.promotion-options {
  display: flex;
  gap: 10px;
  justify-content: center;
  flex-wrap: wrap;
}

.promotion-options button {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.08);
  color: white;
  cursor: pointer;
}

.promotion-options button:hover {
  background: rgba(99, 102, 241, 0.45);
}

.piece-icon {
  font-size: 2rem;
  line-height: 1;
}

.cancel-btn {
  margin-top: 16px;
  padding: 6px 18px;
  border-radius: 8px;
  border: none;
  background: transparent;
  color: #fca5a5;
  cursor: pointer;
}
</style>
