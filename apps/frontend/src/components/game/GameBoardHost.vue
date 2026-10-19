<template>
  <div class="game-board-host">
    <div ref="container" class="game-board-mount" />
    <div v-if="loadError" class="board-error">⚠️ {{ loadError }}</div>
  </div>
</template>

<script setup lang="ts">
// 拡張機能の盤面（@engine/sdk/ui の GameBoard）を載せる枠。
// 盤面はフレームワーク非依存の mount(el, ctx) で載せ、props が変わるたびに update、外すときに unmount する。
// Vue の盤面（defineVueBoard）にはこのコンポーネントの appContext を渡すので、ホストの i18n・Vuetify がそのまま使える。
// サーバーから読み込んだ拡張機能の盤面は iframe に載せる盤面（boardFrame/frameBoard.ts）になっていて、appContext は使わない。
import { getCurrentInstance, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { BaseGameAction, BaseGameState } from "@engine/sdk/GameRules";
import type { AnyGameBoard, GameBoardProps, MountedBoard } from "@engine/sdk/ui";
import { boardI18nFromVue, type VueBoardIntegration } from "@engine/sdk/ui/vueBoard";
import { gameRegistry } from "@engine/extension-host";
import { loadGameBoard } from "@/games/registry";
import { ensureRemoteGameVersion } from "@/extensionBundles/remoteExtensions";
import { gameHost } from "@/gameHost";
import { boardMessagesFor } from "@/i18n";

const props = defineProps<{
  gameType: string;
  /**
   * 部屋を作ったとき・リプレイを記録したときのルールの版。渡すとその版の盤面を出す
   * （拡張機能を更新した後の古い部屋。現行でない版はサーバーから読み込む）
   */
  rulesVersion?: string;
  state: BaseGameState;
  myPlayerId?: string;
  gameId?: string;
  clockSkew?: number;
  /** おすすめの手（ヒント・ヘルプの図解）。ui.help.hints の盤面が描く */
  hint?: BaseGameAction;
}>();
const emit = defineEmits<{ (e: "action", action: BaseGameAction): void }>();

const container = ref<HTMLElement | null>(null);
const loadError = ref<string | null>(null);
const vue: VueBoardIntegration = { appContext: getCurrentInstance()!.appContext };
// フレームワークを使わない盤面に渡す文言（Vue の盤面は appContext の i18n を useI18n で読む）。
// 文言の木（messages）は、サーバーから読み込んだ拡張機能の盤面の iframe に渡す（iframe の中の盤面が自分の vue-i18n を作る）
const { locale, t } = useI18n();
const i18n = boardI18nFromVue(
  locale,
  (key, params) => t(key, params),
  () => boardMessagesFor(locale.value),
);

let mounted: MountedBoard<BaseGameState> | null = null;
// 読み込み中に外された・gameType / rulesVersion が変わったときに、古い読み込み結果を載せないための世代
let generation = 0;

const boardProps = (): GameBoardProps<BaseGameState> => ({
  state: props.state,
  myPlayerId: props.myPlayerId,
  gameId: props.gameId,
  clockSkew: props.clockSkew,
  hint: props.hint,
});

function unmountBoard() {
  generation++;
  try {
    mounted?.unmount();
  } finally {
    mounted = null;
  }
}

async function mountBoard() {
  unmountBoard();
  loadError.value = null;
  const gen = generation;
  const { gameType, rulesVersion } = props;
  if (rulesVersion && !gameRegistry.getDefinitionVersion(gameType, rulesVersion)) {
    await ensureRemoteGameVersion(gameType, rulesVersion);
    if (gen !== generation) return;
  }
  const loading = loadGameBoard(gameType, rulesVersion);
  if (!loading) return;
  let board: AnyGameBoard;
  try {
    board = await loading;
  } catch (err) {
    if (gen === generation) loadError.value = errorText(err);
    return;
  }
  const el = container.value;
  if (gen !== generation || !el) return;
  try {
    mounted = board.mount(el, {
      props: boardProps(),
      send: (action) => emit("action", action),
      host: gameHost,
      i18n,
      integrations: { vue },
    });
  } catch (err) {
    loadError.value = errorText(err);
  }
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

onMounted(mountBoard);
onBeforeUnmount(unmountBoard);
watch(() => [props.gameType, props.rulesVersion] as const, mountBoard);
watch(
  () => [props.state, props.myPlayerId, props.gameId, props.clockSkew, props.hint] as const,
  () => mounted?.update(boardProps()),
);
</script>

<style scoped>
/* 盤面は今までどおり親（.game-container）の直下にあるように振る舞わせる。
   mount 先の要素だけは実体の箱にする（canvas を張る盤面が大きさを測れるように） */
.game-board-host {
  display: contents;
}
.game-board-mount {
  position: relative;
  width: 100%;
  height: 100%;
}
.board-error {
  padding: 12px;
  color: #ff6b6b;
}
</style>
