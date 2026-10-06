<template>
  <div ref="container" class="reversi-board-3d" data-test="reversi-board-3d" />
</template>

<script setup lang="ts">
// リバーシの 3D の盤（ReversiUI）を Vue に載せる部品。何を描くかは props（ReversiBoardView）で渡し、
// マスのクリックを cell で返す。画面のテスト（jsdom には WebGL がない）では DOM のマスを並べる代役に差し替える
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  ReversiUI,
  type ReversiBoardView,
  type ReversiCell,
  type ReversiSide,
} from "@engine/ext-reversi/ui/three/ReversiUI";

const props = defineProps<{
  board: readonly (readonly number[])[];
  viewer?: ReversiSide;
  targets?: readonly ReversiCell[];
  hint?: ReversiCell | null;
  /** ヘルプの図解など: 真上寄りの固定のカメラ */
  compact?: boolean;
}>();

const emit = defineEmits<{ (e: "cell", x: number, y: number): void }>();

const container = ref<HTMLElement | null>(null);
let ui: ReversiUI | null = null;
let observer: ResizeObserver | undefined;

const view = (): ReversiBoardView => ({
  board: props.board,
  viewer: props.viewer ?? 1,
  targets: props.targets,
  hint: props.hint,
});

onMounted(() => {
  const el = container.value;
  if (!el) return;
  ui = new ReversiUI(el, { onCell: (x, y) => emit("cell", x, y), compact: props.compact });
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
.reversi-board-3d {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
}
</style>
