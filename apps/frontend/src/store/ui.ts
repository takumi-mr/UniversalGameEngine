import { defineStore } from "pinia";

const DEV_MODE_KEY = "user-dev-mode";

export const useUIStore = defineStore("ui", {
  state: () => ({
    theme: localStorage.getItem("user-theme") || "light",
    locale: localStorage.getItem("user-locale") || "ja",
    // 開発者モード: 対局画面の生の状態（Debug パネル）などを出す。既定は off
    devMode: localStorage.getItem(DEV_MODE_KEY) === "true",
  }),
  actions: {
    setTheme(theme: string) {
      this.theme = theme;
      localStorage.setItem("user-theme", theme);
    },
    setLocale(locale: string) {
      this.locale = locale;
      localStorage.setItem("user-locale", locale);
    },
    setDevMode(enabled: boolean) {
      this.devMode = enabled;
      localStorage.setItem(DEV_MODE_KEY, String(enabled));
    },
  },
});
