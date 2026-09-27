import { createApp } from "vue";
import "@/style.css";
import App from "@/App.vue";
import router from "@/router";
import i18n from "@/i18n";
import vuetify from "@/plugins/vuetify";
import pinia from "@/store";

// 盤面（拡張機能）へのホストのサービス（GameHost）は GameBoardHost が mount 時に渡す
createApp(App).use(pinia).use(router).use(i18n).use(vuetify).mount("#app");
