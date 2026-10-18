// packages/sdk/ui/vueBoard.ts
//
// Vue の盤面コンポーネントを、フレームワーク非依存の盤面の契約（GameBoard）に包む。
// コンポーネント側は今までどおり GameBoardProps を props で受け取り、`action` イベント（useGameSession の send）で
// アクションを返す。useGameHost() も使える（ルートで ctx.host を provide する）。
//
// ホストが Vue なら ctx.integrations.vue に自分の appContext を渡す。盤面はその appContext の下に render されるので、
// ホストの i18n（useI18n / $t）・Vuetify のコンポーネントがそのまま使える（プラグインを入れ直さない。
// vue-i18n はアプリの unmount で共有のインスタンスを破棄し、Vuetify は install のたびに ID の採番を戻すため）。
// 統合が無ければ（Vue 以外のホスト・iframe の中など）素の Vue で render する。
import {
  defineComponent,
  h,
  provide,
  render,
  shallowReactive,
  watch,
  type AppContext,
  type Component,
  type Ref,
} from "vue";
import type { BaseGameAction, BaseGameState } from "@engine/sdk/GameRules";
import type { BoardI18n, GameBoard, GameBoardProps } from "@engine/sdk/ui/board";
import { GAME_HOST_KEY } from "@engine/sdk/ui/gameHost";

/** Vue のホストが盤面に渡す統合（`ctx.integrations.vue`） */
export interface VueBoardIntegration {
  /** 盤面を載せるホストのアプリの文脈（グローバルコンポーネント・provide・プラグイン） */
  appContext: AppContext;
}

/**
 * ホスト向け: vue-i18n（Composition API）の locale と t から、フレームワークを使わない盤面に渡す
 * `ctx.i18n`（BoardI18n）を作る。コンポーネントの setup の中で呼ぶ（言語の監視はそのコンポーネントと一緒に止まる）
 */
export function boardI18nFromVue(
  locale: Ref<string>,
  translate: (key: string, params: Record<string, string | number>) => string,
): BoardI18n {
  const listeners = new Set<() => void>();
  watch(locale, () => {
    for (const listener of [...listeners]) listener();
  });
  return {
    get locale() {
      return locale.value;
    },
    t: (key, params = {}) => translate(key, params),
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function isVueBoardIntegration(value: unknown): value is VueBoardIntegration {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { appContext?: unknown }).appContext === "object" &&
    (value as { appContext?: unknown }).appContext !== null
  );
}

/** Vue の盤面コンポーネントを GameBoard にする */
export function defineVueBoard<S extends BaseGameState, A extends BaseGameAction>(
  component: Component,
): GameBoard<S, A> {
  return {
    mount(el, ctx) {
      const vue = ctx.integrations.vue;
      if (vue !== undefined && !isVueBoardIntegration(vue)) {
        throw new Error("[defineVueBoard] ctx.integrations.vue must be { appContext }.");
      }
      // state は丸ごと差し替わるので浅い reactive で足りる（届いた state が reactive ならその深さのまま追従する）
      const props = shallowReactive<GameBoardProps<S>>({ ...ctx.props });
      const Root = defineComponent({
        name: "VueBoardRoot",
        setup() {
          provide(GAME_HOST_KEY, ctx.host);
          return () =>
            h(component, {
              state: props.state,
              myPlayerId: props.myPlayerId,
              gameId: props.gameId,
              clockSkew: props.clockSkew,
              // hint を宣言していない盤面に属性として落ちないよう、あるときだけ渡す
              ...(props.hint ? { hint: props.hint } : {}),
              onAction: (action: A) => ctx.send(action),
            });
        },
      });
      const vnode = h(Root);
      if (vue) vnode.appContext = vue.appContext;
      render(vnode, el);
      return {
        update(next) {
          props.state = next.state;
          props.myPlayerId = next.myPlayerId;
          props.gameId = next.gameId;
          props.clockSkew = next.clockSkew;
          props.hint = next.hint;
        },
        unmount() {
          render(null, el);
        },
      };
    },
  };
}

/**
 * Vue の盤面コンポーネントを読み込んで GameBoard にする。
 * このモジュールは Vue を import するので、拡張機能のエントリ（index.ts）では直接使わず、
 * `@engine/sdk/ui/GameUI` の `vueBoard`（このモジュールごと遅延ロードする）を使う
 */
export async function loadVueBoard<S extends BaseGameState, A extends BaseGameAction>(
  loader: () => Promise<{ default: Component }>,
): Promise<{ default: GameBoard<S, A> }> {
  const { default: component } = await loader();
  return { default: defineVueBoard<S, A>(component) };
}
