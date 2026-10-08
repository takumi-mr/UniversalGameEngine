<template>
  <div class="pg-help-diagram" :data-diagram="diagramId">
    <BoardMount
      v-if="scene.ok"
      :ext="ext"
      :state="scene.view"
      :my-player-id="scene.viewer"
      :hint="scene.hint"
    />
    <div v-else class="pg-help-missing">::board {{ diagramId }} — {{ scene.error }}</div>
  </div>
</template>

<script setup lang="ts">
// ヘルプの図解（ui.help.diagrams の局面）。ホストと同じく buildHelpScene（固定シードのエンジン →
// 作者が書き換えた局面 → 閲覧者 "you" の視点でマスク）で作り、盤面に hint を渡す。盤面の操作は受け付けない
import { computed } from "vue";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { AnyGameExtension } from "@engine/sdk/ui";
import { buildHelpScene } from "@engine/shared/help/helpScenes";
import BoardMount from "@engine/extension-builder/playground/BoardMount.vue";

const props = defineProps<{ ext: AnyGameExtension; diagramId: string }>();

type Scene =
  | { ok: true; view: BaseGameState; viewer: string; hint?: BaseGameAction }
  | { ok: false; error: string };

const scene = computed((): Scene => {
  const diagram = props.ext.ui?.help?.diagrams?.[props.diagramId];
  if (!diagram) return { ok: false, error: "no such diagram in ui.help.diagrams" };
  try {
    const built = buildHelpScene(props.ext, diagram);
    // 盤面に渡す状態は、配信と同じく JSON を通した形にする
    const view = JSON.parse(JSON.stringify(built.view())) as BaseGameState;
    return { ok: true, view, viewer: built.viewer, hint: diagram.hint };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});
</script>

<style scoped>
.pg-help-diagram {
  margin: 0.75rem 0;
  border: 1px dashed rgba(127, 127, 127, 0.4);
  border-radius: 8px;
  overflow: hidden;
}
</style>
