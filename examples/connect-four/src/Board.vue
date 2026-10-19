<!--
  四目並べの盤面。ホスト（対局画面・リプレイ画面）が GameBoardProps を渡し、`action` イベントを受け取る。
  盤は 3D（three/ConnectFour3D.ts。Blender で作ったモデルを読み込む）で、この部品は載せ物と文言・投了のボタンを受け持つ。
  「自分は誰か・どの列に置けるか」は useGameSession（合法手）に任せ、ルール判定をここに書かない。
  文言はホストの i18n（index.ts の ui.messages → games.connect_four.board.*）。
-->
<template>
  <div class="c4">
    <p class="c4-status" :class="{ 'c4-status--mine': isMyTurn }">
      <span v-if="myRole" class="c4-disc" :class="`c4-disc--${myRole}`" />
      {{ statusText }}
    </p>

    <div
      ref="container"
      class="c4-stage"
      role="img"
      :aria-label="t('games.connect_four.name')"
      data-test="c4-stage"
    />
    <p v-if="webglError" class="c4-error">{{ webglError }}</p>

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
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useGameSession, type GameBoardEmits, type GameBoardProps } from "@takumi-mr/uge-sdk/vue";
import {
  COLUMNS,
  ConnectFourRuleset,
  type ConnectFourAction,
  type ConnectFourState,
  type Seat,
} from "./rules";
import { ConnectFour3D, type ConnectFourView } from "./three/ConnectFour3D";

const props = defineProps<GameBoardProps<ConnectFourState>>();
const emit = defineEmits<GameBoardEmits<ConnectFourAction>>();
const { t } = useI18n();

const { isPlayer, isPlaying, isMyTurn, myRole, can, send } = useGameSession(
  props,
  emit,
  ConnectFourRuleset,
);

// 置けるかは合法手から判定する（手番・満杯の列はルールセットが決める）
const canDrop = (col: number) => can((a) => a.type === "DROP" && a.col === col);

const view = (): ConnectFourView => ({
  board: props.state.board,
  lastMove: props.state.lastMove,
  winning: props.state.winner?.cells ?? [],
  playableColumns: Array.from({ length: COLUMNS }, (_, col) => col).filter(canDrop),
  mySeat: myRole.value as Seat | undefined,
});

const container = ref<HTMLElement | null>(null);
const webglError = ref<string | null>(null);
let ui: ConnectFour3D | null = null;
let observer: ResizeObserver | undefined;

onMounted(() => {
  const el = container.value;
  if (!el) return;
  try {
    ui = new ConnectFour3D(el, {
      onColumn: (col) => {
        if (canDrop(col)) send({ type: "DROP", col });
      },
    });
  } catch (err) {
    // WebGL が使えない環境（古い端末・無効にしたブラウザ）
    webglError.value = err instanceof Error ? err.message : String(err);
    return;
  }
  ui.update(view());
  // 対局画面の配置が変わったとき（パネルの開閉など）も盤を収め直す
  observer = new ResizeObserver(() => {
    if (ui && el.clientWidth && el.clientHeight) ui.resize(el.clientWidth, el.clientHeight);
  });
  observer.observe(el);
});

watch(
  () => [props.state, props.myPlayerId] as const,
  () => ui?.update(view()),
);

onBeforeUnmount(() => {
  observer?.disconnect();
  ui?.dispose();
  ui = null;
});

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
.c4-stage {
  position: relative;
  width: min(100%, 40rem);
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 16px;
}
.c4-disc {
  display: inline-block;
  width: 1.1rem;
  height: 1.1rem;
  border-radius: 50%;
}
.c4-disc--1 {
  background: radial-gradient(circle at 35% 35%, #f87171, #dc2626);
}
.c4-disc--2 {
  background: radial-gradient(circle at 35% 35%, #fde047, #eab308);
}
.c4-error {
  margin: 0;
  color: #dc2626;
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
