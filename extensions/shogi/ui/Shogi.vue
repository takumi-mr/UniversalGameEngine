<template>
  <div v-if="state" class="shogi">
    <ShogiBoard3D
      class="board-layer"
      :board="state.board"
      :hands="state.hands"
      :viewer="viewer"
      :selected="selected"
      :targets="targets"
      :hint="hintView"
      :compact="gameId === 'help'"
      @cell="onCell"
      @hand="onHand"
    />

    <div class="overlay">
      <div v-if="state.status === 'PLAYING'" class="turn-indicator" data-test="turn">
        {{ t("ui.turn") }}
        <span :class="state.turn === 1 ? 'color-sente' : 'color-gote'">
          {{ state.turn === 1 ? t("ui.sente") : t("ui.gote") }}
        </span>
      </div>
    </div>

    <div v-if="pendingPromotion" class="promote-dialog" data-test="promote">
      <p>{{ t("ui.promote_question") }}</p>
      <div class="dialog-buttons">
        <button data-test="promote-yes" @click="confirmPromotion(true)">
          {{ t("ui.promote") }}
        </button>
        <button data-test="promote-no" @click="confirmPromotion(false)">
          {{ t("ui.no_promote") }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// 将棋の画面。盤は 3D（ShogiBoard3D）で、持ち駒は駒台に並べる。
// 指せる手はルールセットの合法手から決める（行けるマス・打てるマス・成る / 成らないの選択）
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import ShogiBoard3D from "@engine/ext-shogi/ui/ShogiBoard3D.vue";
import { ShogiRuleset } from "@engine/ext-shogi/rules/ShogiRuleset";
import type { ShogiState, ShogiAction } from "@engine/ext-shogi/rules/ShogiRuleset";
import type { ShogiSide } from "@engine/ext-shogi/ui/three/Shogi3DUI";
import { useGameSession } from "@engine/sdk/vue";

const props = defineProps<{
  state: ShogiState;
  myPlayerId?: string;
  gameId?: string;
  /** おすすめの手（ヒント・ヘルプの図解・チュートリアル）。動かす駒と行き先を光らせる */
  hint?: ShogiAction;
}>();

const emit = defineEmits<{
  (e: "action", action: ShogiAction): void;
}>();

const { isMyTurn, myRole, legalActions, send, hint } = useGameSession(props, emit, ShogiRuleset);

const { t: rawT } = useI18n();
const t = (key: string) => rawT(`games.shogi.${key}`);

/** 自分の側（観戦者は先手側から見る） */
const mySide = computed<ShogiSide>(() => (myRole.value === "-1" ? -1 : 1));
const viewer = mySide;

/** 選んでいる駒（盤上の駒なら from、持ち駒なら piece） */
const selected = ref<{ from?: number; side?: ShogiSide; piece?: number } | null>(null);
/** 成る・成らないのどちらも指せるときに、選んでもらう手 */
const pendingPromotion = ref<{ from: number; to: number } | null>(null);

type BoardMove = ShogiAction & { to: number };
const boardMoves = computed(() =>
  legalActions.value.filter(
    (a): a is BoardMove => (a.type === "MOVE" || a.type === "DROP") && a.to !== undefined,
  ),
);

/** 選んでいる駒で指せる手 */
const movesOfSelection = computed(() => {
  const sel = selected.value;
  if (!sel) return [];
  return boardMoves.value.filter((a) =>
    sel.piece !== undefined
      ? a.type === "DROP" && a.piece === sel.piece
      : a.type === "MOVE" && a.from === sel.from,
  );
});
const targets = computed(() => [...new Set(movesOfSelection.value.map((a) => a.to))]);

// 局面が変わったら選ぶのをやめる
watch(
  () => props.state.board,
  () => {
    selected.value = null;
    pendingPromotion.value = null;
  },
);

function onCell(index: number) {
  if (!isMyTurn.value) return;
  pendingPromotion.value = null;
  if (selected.value && targets.value.includes(index)) {
    play(index);
    return;
  }
  const movable = boardMoves.value.some((a) => a.type === "MOVE" && a.from === index);
  selected.value = movable && selected.value?.from !== index ? { from: index } : null;
}

function onHand(side: ShogiSide, piece: number) {
  if (!isMyTurn.value || side !== mySide.value) return;
  pendingPromotion.value = null;
  const droppable = boardMoves.value.some((a) => a.type === "DROP" && a.piece === piece);
  selected.value = droppable && selected.value?.piece !== piece ? { side, piece } : null;
}

/** 選んだ駒を to へ。成る・成らないの両方が指せるなら選んでもらう */
function play(to: number) {
  const candidates = movesOfSelection.value.filter((a) => a.to === to);
  const sel = selected.value;
  if (candidates.length > 1 && sel?.from !== undefined) {
    pendingPromotion.value = { from: sel.from, to };
    return;
  }
  selected.value = null;
  const action = candidates[0];
  if (!action) return;
  send(
    action.type === "DROP"
      ? { type: "DROP", piece: action.piece, to }
      : { type: "MOVE", from: action.from, to, promote: action.promote },
  );
}

function confirmPromotion(promote: boolean) {
  const p = pendingPromotion.value;
  pendingPromotion.value = null;
  selected.value = null;
  if (p) send({ type: "MOVE", from: p.from, to: p.to, promote });
}

/** 光らせる手（ヒント・ヘルプ）。持ち駒を打つ手は自分の駒台の駒を光らせる */
const hintView = computed(() => {
  const h = hint.value;
  if (!h || (h.type !== "MOVE" && h.type !== "DROP")) return null;
  return { from: h.from, to: h.to, piece: h.piece, side: mySide.value };
});
</script>

<style scoped>
.shogi {
  width: 100%;
  height: 100%;
  position: relative;
  background: #050505;
}

.board-layer {
  position: absolute;
  inset: 0;
}

.overlay {
  position: absolute;
  top: 16px;
  left: 16px;
  right: 16px;
  display: flex;
  justify-content: space-between;
  pointer-events: none;
}

.turn-indicator {
  background: rgba(0, 0, 0, 0.75);
  padding: 8px 16px;
  border-radius: 8px;
  color: white;
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.color-sente {
  color: #4ade80;
  font-weight: bold;
}
.color-gote {
  color: #f87171;
  font-weight: bold;
}

.promote-dialog {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  background: rgba(30, 41, 59, 0.95);
  padding: 24px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 16px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6);
  color: white;
  text-align: center;
}

.promote-dialog p {
  margin: 0 0 16px;
  font-size: 1.15em;
  font-weight: bold;
}

.dialog-buttons {
  display: flex;
  gap: 12px;
  justify-content: center;
}

.promote-dialog button {
  padding: 10px 24px;
  border-radius: 10px;
  border: none;
  cursor: pointer;
  font-weight: 600;
  color: white;
  background: rgba(255, 255, 255, 0.12);
}

.promote-dialog button:first-child {
  background: #6366f1;
}
</style>
