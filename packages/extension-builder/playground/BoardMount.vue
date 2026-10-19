<template>
  <div class="board-mount">
    <div ref="container" class="board-mount-el" />
    <div v-if="error" class="board-error">⚠️ {{ error }}</div>
  </div>
</template>

<script setup lang="ts">
// 拡張機能の盤面を載せる枠（ホストの GameBoardHost.vue と同じ契約: mount(el, ctx) → update / unmount）。
// バンドル（形式 2）は自分の Vue・SDK を持つので、ホストの盤面の iframe と同じく appContext は渡さない
// （Vue の盤面は自分のアプリを作り、文言の木 i18n.messages で自分の vue-i18n を用意する）
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { AnyGameBoard, AnyGameExtension, GameBoardProps, MountedBoard } from "@engine/sdk/ui";
import { boardI18nFromVue } from "@engine/sdk/ui/vueBoard";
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
// 盤面に渡す文言（ホストの盤面の iframe と同じ。Vue の盤面は messages から自分の vue-i18n を作る）
const { locale, t, getLocaleMessage } = useI18n({ useScope: "global" });
const i18n = boardI18nFromVue(
  locale,
  (key, params) => t(key, params),
  () => getLocaleMessage(locale.value) as Record<string, unknown>,
);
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
      integrations: {},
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
