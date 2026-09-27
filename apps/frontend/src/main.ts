import { createApp } from "vue";
import "@/style.css";
import App from "@/App.vue";
import router from "@/router";
import i18n from "@/i18n";
import vuetify from "@/plugins/vuetify";
import pinia from "@/store";
import { provideGameHost } from "@engine/sdk/ui";
import { gameHost } from "@/gameHost";

const app = createApp(App).use(pinia).use(router).use(i18n).use(vuetify);
// 盤面コンポーネント（拡張機能）がローカルのエンジンを作れるようにする（useGameHost）
provideGameHost(app, gameHost);
app.mount("#app");
