<template>
  <figure class="help-diagram">
    <HelpBoard
      v-if="scene.ok"
      :game-type="gameType"
      :rules-version="rulesVersion"
      :state="scene.view"
      :viewer="scene.viewer"
      :hint="scene.hint"
      read-only
    />
    <div v-else class="help-diagram-error">
      ⚠️ {{ $t("help.diagram_error", { id: diagramId }) }}
    </div>
  </figure>
</template>

<script setup lang="ts">
// 本文の `::board <id>` の図解。ui.help.diagrams の局面を固定シードのエンジンで作り、閲覧者の視点で盤面に出す
import { computed } from "vue";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import { buildHelpScene } from "@engine/shared/help/helpScenes";
import HelpBoard from "@/components/help/HelpBoard.vue";
import { helpDefinition } from "@/help/helpMessages";

const props = defineProps<{ gameType: string; rulesVersion?: string; diagramId: string }>();

type Scene =
  | { ok: true; view: BaseGameState; viewer: string; hint?: BaseGameAction }
  | { ok: false };

const scene = computed((): Scene => {
  const found = helpDefinition(props.gameType, props.rulesVersion);
  const diagram = found?.help?.diagrams?.[props.diagramId];
  if (!found || !diagram) return { ok: false };
  try {
    const built = buildHelpScene(found.def, diagram);
    return { ok: true, view: built.view(), viewer: built.viewer, hint: diagram.hint };
  } catch (err) {
    console.error(`[help] diagram ${props.gameType}/${props.diagramId} failed:`, err);
    return { ok: false };
  }
});
</script>

<style scoped>
.help-diagram {
  margin: 12px 0;
}
.help-diagram-error {
  padding: 12px;
  color: rgb(var(--v-theme-error));
}
</style>
