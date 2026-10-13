import { defineStore } from "pinia";

/** 選べるテーマ（id は Vuetify のテーマ名） */
export const THEMES = [
  { id: "light", name: "Light", icon: "mdi-white-balance-sunny" },
  { id: "dark", name: "Dark", icon: "mdi-weather-night" },
  { id: "cyberpunk", name: "Cyberpunk", icon: "mdi-robot" },
  { id: "forest", name: "Forest", icon: "mdi-tree" },
] as const;

const THEME_KEY = "user-theme";
const LOCALE_KEY = "user-locale";

const readStorage = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** 起動時のテーマ（保存した設定 → light）。Vuetify の defaultTheme にも使う */
export function initialTheme(): string {
  const saved = readStorage(THEME_KEY);
  return saved && THEMES.some((t) => t.id === saved) ? saved : "light";
}

/** 起動時の言語（保存した設定 → ブラウザの言語）。vue-i18n の locale にも使う */
export function initialLocale(): "ja" | "en" {
  const saved = readStorage(LOCALE_KEY);
  if (saved === "ja" || saved === "en") return saved;
  return typeof navigator !== "undefined" && navigator.language.startsWith("ja") ? "ja" : "en";
}

const DEV_MODE_KEY = "user-dev-mode";

export const useUIStore = defineStore("ui", {
  state: () => ({
    theme: initialTheme(),
    locale: initialLocale() as string,
    // 開発者モード: 対局画面の生の状態（Debug パネル）などを出す。既定は off
    devMode: localStorage.getItem(DEV_MODE_KEY) === "true",
  }),
  actions: {
    setTheme(theme: string) {
      this.theme = theme;
      localStorage.setItem(THEME_KEY, theme);
    },
    setLocale(locale: string) {
      this.locale = locale;
      localStorage.setItem(LOCALE_KEY, locale);
    },
    setDevMode(enabled: boolean) {
      this.devMode = enabled;
      localStorage.setItem(DEV_MODE_KEY, String(enabled));
    },
  },
});
