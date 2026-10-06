<template>
  <div ref="container" class="shogi-board-3d" data-test="shogi-board-3d" />
</template>

<script setup lang="ts">
// 将棋の 3D の盤（Shogi3DUI）を Vue に載せる部品。将棋と詰将棋の画面が共用する。
// 何を描くかは props（ShogiBoardView）で渡し、マス・持ち駒のクリックを cell / hand で返す。
// 画面のテスト（jsdom には WebGL がない）では、この部品を DOM のマスを並べる代役に差し替える
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  Shogi3DUI,
  type HandCounts,
  type ShogiBoardView,
  type ShogiSide,
} from "@engine/ext-shogi/ui/three/Shogi3DUI";

const props = defineProps<{
  board: readonly number[];
  hands: { 1: HandCounts; "-1": HandCounts };
  showHands?: { 1: boolean; "-1": boolean };
  viewer?: ShogiSide;
  selected?: ShogiBoardView["selected"];
  targets?: readonly number[];
  hint?: ShogiBoardView["hint"];
  lastTo?: number;
  /** ヘルプの図解など: 真上寄りの固定のカメラ */
  compact?: boolean;
}>();

const emit = defineEmits<{
  (e: "cell", index: number): void;
  (e: "hand", side: ShogiSide, piece: number): void;
}>();

const container = ref<HTMLElement | null>(null);
let ui: Shogi3DUI | null = null;
let observer: ResizeObserver | undefined;

const view = (): ShogiBoardView => ({
  board: props.board,
  hands: props.hands,
  showHands: props.showHands,
  viewer: props.viewer ?? 1,
  selected: props.selected,
  targets: props.targets,
  hint: props.hint,
  lastTo: props.lastTo,
});

onMounted(() => {
  const el = container.value;
  if (!el) return;
  ui = new Shogi3DUI(el, {
    onCell: (index) => emit("cell", index),
    onHand: (side, piece) => emit("hand", side, piece),
    compact: props.compact,
  });
  void ui.update(view());
  // 対局画面の配置が変わったとき（パネルの開閉・ヘルプの枠など）も盤を収め直す
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(() => {
      if (ui && el.clientWidth && el.clientHeight) ui.resize(el.clientWidth, el.clientHeight);
    });
    observer.observe(el);
  }
});

watch(
  () => view(),
  (next) => void ui?.update(next),
  { deep: true },
);

onBeforeUnmount(() => {
  observer?.disconnect();
  ui?.dispose();
  ui = null;
});
</script>

<style scoped>
.shogi-board-3d {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
}
</style>
