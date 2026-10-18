<template>
  <div class="board-mount">
    <div ref="container" class="board-mount-el" />
    <div v-if="error" class="board-error">⚠️ {{ error }}</div>
  </div>
</template>

<script setup lang="ts">
// 拡張機能の盤面を載せる枠（ホストの GameBoardHost.vue と同じ契約: mount(el, ctx) → update / unmount）。
// Vue の盤面にはこのページの appContext を渡すので、i18n・Vuetify がホストと同じように使える
import { getCurrentInstance, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { AnyGameBoard, AnyGameExtension, GameBoardProps, MountedBoard } from "@engine/sdk/ui";
import { boardI18nFromVue, type VueBoardIntegration } from "@engine/sdk/ui/vueBoard";
import { UniversalEngine } from "@engine/shared/UniversalEngine";

const props = defineProps<{
  ext: AnyGameExtension;
  state: BaseGameState;
  myPlayerId?: string;
  /** おすすめの手（ヒント・ヘルプの図解）。ui.help.hints の盤面が描く */
  hint?: BaseGameAction;
}>();
const emit = defineEmits<{ action: [action: BaseGameAction] }>();

const container = ref<HTMLElement | null>(null);
const error = ref<string | null>(null);
const vue: VueBoardIntegration = { appContext: getCurrentInstance()!.appContext };
// フレームワークを使わない盤面に渡す文言（ホストと同じ）
const { locale, t } = useI18n();
const i18n = boardI18nFromVue(locale, (key, params) => t(key, params));
let mounted: MountedBoard<BaseGameState> | null = null;

const boardProps = (): GameBoardProps<BaseGameState> => ({
  state: props.state,
  myPlayerId: props.myPlayerId,
  gameId: "playground",
  clockSkew: 0,
  // ホストと同じく、hint があるときだけ渡す
  ...(props.hint ? { hint: props.hint } : {}),
});

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function mount() {
  mounted?.unmount();
  mounted = null;
  error.value = null;
  const loader = props.ext.ui?.board;
  if (!loader) {
    error.value = "This extension has no ui.board";
    return;
  }
  let board: AnyGameBoard;
  try {
    board = (await loader()).default;
  } catch (err) {
    error.value = message(err);
    return;
  }
  if (!container.value) return;
  try {
    mounted = board.mount(container.value, {
      props: boardProps(),
      send: (action) => emit("action", action),
      // 盤面がローカルでエンジンを動かすとき（クライアント側予測）に使う。ホストと同じ実装
      host: { createLocalEngine: (ruleset, options = {}) => new UniversalEngine(ruleset, options) },
      i18n,
      integrations: { vue },
    });
  } catch (err) {
    error.value = message(err);
  }
}

onMounted(mount);
onBeforeUnmount(() => mounted?.unmount());
watch(() => props.ext, mount);
watch(
  () => [props.state, props.myPlayerId, props.hint] as const,
  () => {
    try {
      mounted?.update(boardProps());
    } catch (err) {
      error.value = message(err);
    }
  },
);
</script>

<style scoped>
.board-mount {
  position: relative;
  min-height: 420px;
}
.board-mount-el {
  width: 100%;
  min-height: 420px;
}
.board-error {
  margin: 1rem;
  padding: 0.75rem 1rem;
  border-radius: 8px;
  background: #fee2e2;
  color: #991b1b;
  white-space: pre-wrap;
}
</style>
