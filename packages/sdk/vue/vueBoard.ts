// packages/sdk/vue/vueBoard.ts
//
// Vue の盤面コンポーネントを、フレームワーク非依存の盤面の契約（GameBoard）に包む。
// コンポーネント側は今までどおり GameBoardProps を props で受け取り、`action` イベント（useGameSession の send）で
// アクションを返す。useGameHost() も使える（ルートで ctx.host を provide する）。
//
// ホストが Vue なら ctx.integrations.vue に自分の appContext を渡す。盤面はその appContext の下に render されるので、
// ホストの i18n（useI18n / $t）・Vuetify のコンポーネントがそのまま使える（プラグインを入れ直さない。
// vue-i18n はアプリの unmount で共有のインスタンスを破棄し、Vuetify は install のたびに ID の採番を戻すため）。
// 統合が無ければ（盤面の iframe の中など。拡張機能が自分の Vue を持つ）盤面だけのアプリを作る。vue-i18n を import できれば
// ctx.i18n の文言（messages）と言語で入れるので、useI18n / $t は同じキーで読める。ほかのプラグイン（Vuetify など）は
// options.setupApp で入れる（ホストの Vuetify のコンポーネントは使えない。色は iframe が --v-theme-* の CSS 変数で渡す）。
import {
  createApp,
  defineComponent,
  h,
  provide,
  render,
  shallowReactive,
  watch,
  type App,
  type AppContext,
  type Component,
  type Ref,
} from "vue";
import type { BaseGameAction, BaseGameState } from "@engine/sdk/GameRules";
import {
  guardBoardTranslate,
  type BoardContext,
  type BoardI18n,
  type GameBoard,
  type GameBoardProps,
} from "@engine/sdk/ui/board";
import { GAME_HOST_KEY } from "@engine/sdk/vue/gameHost";

/**
 * Vue の盤面コンポーネントが発行するイベント。`defineEmits<GameBoardEmits<MyAction>>()`。
 * defineVueBoard が `ctx.send` につなぐ
 */
export interface GameBoardEmits<A extends BaseGameAction> {
  (e: "action", action: A): void;
}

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
  /** 今の言語の文言の木（盤面が自分の vue-i18n を作るとき。BoardI18n.messages） */
  messages?: () => Readonly<Record<string, unknown>>,
): BoardI18n {
  // 読めない文言（書式の誤り）で盤面が落ちないよう、例外はキーにする（BoardI18n.t の約束）
  const t = guardBoardTranslate(translate);
  const listeners = new Set<() => void>();
  watch(locale, () => {
    for (const listener of [...listeners]) listener();
  });
  return {
    get locale() {
      return locale.value;
    },
    get messages() {
      return messages?.();
    },
    t,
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

export interface VueBoardOptions {
  /**
   * 盤面だけのアプリ（盤面の iframe の中）を作ったとき、mount の前に呼ぶ（プラグインを入れる）。
   * ホストのアプリの中（ctx.integrations.vue がある）では呼ばない
   */
  setupApp?: (app: App, ctx: BoardContext<BaseGameState, BaseGameAction>) => void | Promise<void>;
}

/** vue-i18n（盤面だけのアプリで使う。拡張機能のバンドルに入っていなければ無し） */
type VueI18nModule = typeof import("vue-i18n");

let vueI18n: Promise<VueI18nModule | null> | null = null;
const loadVueI18n = (): Promise<VueI18nModule | null> =>
  (vueI18n ??= import("vue-i18n").catch(() => null));

/** 盤面だけのアプリに、ctx.i18n の文言と言語で vue-i18n を入れる。言語が変わったら追従する。返した関数で止める */
async function installBoardI18n(app: App, i18n: BoardI18n | undefined): Promise<() => void> {
  if (!i18n) return () => {};
  const mod = await loadVueI18n();
  if (!mod) return () => {};
  const instance = mod.createI18n({
    legacy: false,
    globalInjection: true,
    locale: i18n.locale,
    messages: { [i18n.locale]: (i18n.messages ?? {}) as Record<string, never> },
    missingWarn: false,
    fallbackWarn: false,
  });
  app.use(instance);
  return i18n.onChange(() => {
    instance.global.setLocaleMessage(i18n.locale, (i18n.messages ?? {}) as Record<string, never>);
    (instance.global.locale as unknown as Ref<string>).value = i18n.locale;
  });
}

/** Vue の盤面コンポーネントを GameBoard にする */
export function defineVueBoard<S extends BaseGameState, A extends BaseGameAction>(
  component: Component,
  options: VueBoardOptions = {},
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
      const update = (next: GameBoardProps<S>) => {
        props.state = next.state;
        props.myPlayerId = next.myPlayerId;
        props.gameId = next.gameId;
        props.clockSkew = next.clockSkew;
        props.hint = next.hint;
      };
      if (!vue) return mountStandalone(Root, el, ctx, options, update);
      const vnode = h(Root);
      vnode.appContext = vue.appContext;
      render(vnode, el);
      return {
        update,
        unmount() {
          render(null, el);
        },
      };
    },
  };
}

/**
 * 盤面だけのアプリで載せる（ホストの appContext が無いとき）。プラグインの用意を待ってから mount する
 * （その間の update は props に入るので、mount したときには最新の状態で描かれる）
 */
function mountStandalone<S extends BaseGameState, A extends BaseGameAction>(
  Root: Component,
  el: HTMLElement,
  ctx: BoardContext<S, A>,
  options: VueBoardOptions,
  update: (next: GameBoardProps<S>) => void,
) {
  const app = createApp(Root);
  let mounted = false;
  let unmounted = false;
  let stopI18n = () => {};
  const ready = (async () => {
    stopI18n = await installBoardI18n(app, ctx.i18n);
    await options.setupApp?.(app, ctx as unknown as BoardContext<BaseGameState, BaseGameAction>);
    if (unmounted) return;
    app.mount(el);
    mounted = true;
  })();
  ready.catch((err: unknown) => {
    if (unmounted) return;
    el.textContent = `⚠️ ${err instanceof Error ? err.message : String(err)}`;
    console.error("[defineVueBoard] The board could not be mounted:", err);
  });
  return {
    update,
    unmount() {
      unmounted = true;
      stopI18n();
      if (mounted) app.unmount();
    },
  };
}

/**
 * Vue の盤面コンポーネントを読み込んで GameBoard にする。
 * このモジュールは Vue を import するので、拡張機能のエントリ（index.ts）では直接使わず、
 * `@engine/sdk/ui/GameUI` の `vueBoard`（`@engine/sdk/vue` ごと遅延ロードする）を使う
 */
export async function loadVueBoard<S extends BaseGameState, A extends BaseGameAction>(
  loader: () => Promise<{ default: Component }>,
  options?: VueBoardOptions,
): Promise<{ default: GameBoard<S, A> }> {
  const { default: component } = await loader();
  return { default: defineVueBoard<S, A>(component, options) };
}
