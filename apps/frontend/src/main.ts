import { createApp } from "vue";
import "@/style.css";
import App from "@/App.vue";
import router from "@/router";
import i18n from "@/i18n";
import vuetify from "@/plugins/vuetify";
import pinia from "@/store";
import { API_BASE_URL } from "@/config";
import { loadRemoteExtensions } from "@/extensionBundles/remoteExtensions";

// 盤面（拡張機能）へのホストのサービス（GameHost）は GameBoardHost が mount 時に渡す
// サーバーにインストールされた拡張機能（ビルド済みのバンドル）を登録してから画面を出す
// （部屋の URL を直接開いたときも、そのゲームの定義が揃っているように。一覧が取れなくても起動は続ける）
await loadRemoteExtensions(API_BASE_URL);

createApp(App).use(pinia).use(router).use(i18n).use(vuetify).mount("#app");
