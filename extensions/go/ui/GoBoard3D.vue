<template>
  <div ref="container" class="go-board-3d" data-test="go-board-3d" />
</template>

<script setup lang="ts">
// 囲碁の 3D の盤（Go3DUI）を Vue に載せる部品。何を描くかは props（GoBoardView）で渡し、
// 交点のクリックを point で返す。画面のテスト（jsdom には WebGL がない）では DOM の交点を並べる代役に差し替える
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Go3DUI, type GoBoardView, type GoSide } from "@engine/ext-go/ui/three/GoUI";

const props = defineProps<{
  board: readonly number[];
  size: number;
  viewer?: GoSide;
  hint?: number | null;
  playable?: readonly number[];
  turn?: GoSide;
  /** ヘルプの図解など: 真上寄りの固定のカメラ */
  compact?: boolean;
}>();

const emit = defineEmits<{ (e: "point", index: number): void }>();

const container = ref<HTMLElement | null>(null);
let ui: Go3DUI | null = null;
let observer: ResizeObserver | undefined;

const view = (): GoBoardView => ({
  board: props.board,
  size: props.size,
  viewer: props.viewer ?? 1,
  hint: props.hint,
  playable: props.playable,
  turn: props.turn,
});

onMounted(() => {
  const el = container.value;
  if (!el) return;
  ui = new Go3DUI(el, { onPoint: (index) => emit("point", index), compact: props.compact });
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
.go-board-3d {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
}
</style>
