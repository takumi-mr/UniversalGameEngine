// apps/frontend/src/extensions/sharedModules.ts
//
// サーバーから読み込むビルド済みの拡張機能（バンドル）に渡すモジュール（@engine/extension-host/sharedModules）。
// core（SDK・zod）に、画面で使う Vue・i18n・Vuetify・three と SDK の画面向けのエントリを足す。
// どれもホスト（このアプリ）と同じ実体を渡す（Vue のリアクティビティ・SDK の provide キーを共有するため）。
import { coreSharedModules, type SharedModuleLoaders } from "@engine/extension-host/sharedModules";

export const frontendSharedModules: SharedModuleLoaders = {
  ...coreSharedModules,
  "@engine/sdk/ui": () => import("@engine/sdk/ui"),
  "@engine/sdk/ui/vueBoard": () => import("@engine/sdk/ui/vueBoard"),
  "@engine/sdk/ui/three/BaseThreeUI": () => import("@engine/sdk/ui/three/BaseThreeUI"),
  vue: () => import("vue"),
  "vue-i18n": () => import("vue-i18n"),
  vuetify: () => import("vuetify"),
  three: () => import("three"),
};
