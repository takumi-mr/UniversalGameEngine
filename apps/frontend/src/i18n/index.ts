import { createI18n } from "vue-i18n";
import { installedExtensions } from "@engine/extension-host";
import type { GameMessages } from "@engine/sdk/ui";
import en from "@/i18n/locales/en.json";
import ja from "@/i18n/locales/ja.json";

type Locale = "en" | "ja";
type MessageSchema = typeof en & { games: Record<string, GameMessages> };

/**
 * 拡張機能の文言（ui.messages）を `games.<type>` の下に集める。
 * そのロケールの文言が無いゲームは en（フォールバック）を使う
 */
export function gameMessagesFor(locale: Locale): Record<string, GameMessages> {
  return Object.fromEntries(
    installedExtensions.flatMap((ext) => {
      const messages = ext.ui?.messages?.[locale] ?? ext.ui?.messages?.en;
      return messages ? [[ext.type, messages] as const] : [];
    }),
  );
}

/** ホストの文言 + 拡張機能の文言 */
export function messagesFor(locale: Locale): MessageSchema {
  const base = locale === "ja" ? ja : en;
  return { ...base, games: gameMessagesFor(locale) };
}

const i18n = createI18n<[MessageSchema], Locale>({
  legacy: false, // Use Composition API
  locale: navigator.language.startsWith("ja") ? "ja" : "en",
  fallbackLocale: "en",
  messages: {
    en: messagesFor("en"),
    ja: messagesFor("ja"),
  },
});

export default i18n;
