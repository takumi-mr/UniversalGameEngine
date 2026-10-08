// packages/extension-builder/playground/main.ts
//
// uge-ext dev のプレイグラウンドの入口。ホストのフロントと同じく Vue・vue-i18n・Vuetify を用意する
// （拡張機能の盤面はこのページの appContext の下に描かれるので、i18n と Vuetify の部品がそのまま使える）。
import { createApp } from "vue";
import { createI18n } from "vue-i18n";
import "vuetify/styles";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import { aliases, mdi } from "vuetify/iconsets/mdi";
import "@mdi/font/css/materialdesignicons.css";
import App from "@engine/extension-builder/playground/App.vue";
import { playgroundMessages } from "@engine/extension-builder/playground/messages";

const saved = (() => {
  try {
    return localStorage.getItem("uge-playground-locale");
  } catch {
    return null;
  }
})();

const i18n = createI18n({
  legacy: false,
  locale: saved ?? (navigator.language.startsWith("ja") ? "ja" : "en"),
  fallbackLocale: "en",
  // ゲームの文言（games.<type>）は読み込んだ後に足す
  messages: playgroundMessages,
  missingWarn: false,
  fallbackWarn: false,
});

const vuetify = createVuetify({
  components,
  directives,
  icons: { defaultSet: "mdi", aliases, sets: { mdi } },
});

createApp(App).use(i18n).use(vuetify).mount("#app");
