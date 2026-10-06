<template>
  <div ref="container" class="chess-board-3d" data-test="chess-board-3d" />
</template>

<script setup lang="ts">
// チェスの 3D の盤（Chess3DUI）を Vue に載せる部品。何を描くかは props（ChessBoardView）で渡し、
// マスのクリックを cell で返す。画面のテスト（jsdom には WebGL がない）では DOM のマスを並べる代役に差し替える
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  Chess3DUI,
  type ChessBoardView,
  type ChessSide,
} from "@engine/ext-chess/ui/three/Chess3DUI";

const props = defineProps<{
  board: readonly number[];
  viewer?: ChessSide;
  selected?: number | null;
  targets?: readonly number[];
  hint?: ChessBoardView["hint"];
  check?: number | null;
  /** ヘルプの図解など: 真上寄りの固定のカメラ */
  compact?: boolean;
}>();

const emit = defineEmits<{ (e: "cell", index: number): void }>();

const container = ref<HTMLElement | null>(null);
let ui: Chess3DUI | null = null;
let observer: ResizeObserver | undefined;

const view = (): ChessBoardView => ({
  board: props.board,
  viewer: props.viewer ?? 1,
  selected: props.selected,
  targets: props.targets,
  hint: props.hint,
  check: props.check,
});

onMounted(() => {
  const el = container.value;
  if (!el) return;
  ui = new Chess3DUI(el, { onCell: (index) => emit("cell", index), compact: props.compact });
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
.chess-board-3d {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
}
</style>
