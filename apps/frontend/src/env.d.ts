/// <reference types="vite/client" />
declare module "vuetify/styles";

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const component: DefineComponent<{}, {}, any>;
  export default component;
}

/** サンドボックス（QuickJS）の中で最初に評価するゲスト側のコード（vite.config.ts の uge-guest-runtime がまとめる） */
declare module "virtual:uge-guest-runtime" {
  const code: string;
  export default code;
}
