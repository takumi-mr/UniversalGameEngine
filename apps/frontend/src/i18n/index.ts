import { createI18n } from "vue-i18n";
import {
  isCurrentExtension,
  listCurrentExtensions,
  onExtensionRegistered,
} from "@engine/extension-host";
import type { AnyGameExtension, GameMessages } from "@engine/sdk/ui";
import { initialLocale } from "@/store/ui";
import en from "@/i18n/locales/en.json";
import ja from "@/i18n/locales/ja.json";

type Locale = "en" | "ja";
type MessageSchema = typeof en & { games: Record<string, GameMessages> };

/**
 * 拡張機能 1 つの文言。そのロケールの文言が無ければ en（フォールバック）、
 * 文言を持たない拡張機能はゲーム定義の name / description / rules を使う（ロビーに名前を出すため）
 */
function extensionMessages(ext: AnyGameExtension, locale: Locale): GameMessages {
  return (
    ext.ui?.messages?.[locale] ??
    ext.ui?.messages?.en ?? {
      name: ext.name,
      description: ext.description,
      ...(ext.rules ? { rules: ext.rules } : {}),
    }
  );
}

/** 拡張機能の文言（ui.messages）を `games.<type>` の下に集める */
export function gameMessagesFor(locale: Locale): Record<string, GameMessages> {
  return Object.fromEntries(
    listCurrentExtensions().map((ext) => [ext.type, extensionMessages(ext, locale)] as const),
  );
}

/** ホストの文言 + 拡張機能の文言 */
export function messagesFor(locale: Locale): MessageSchema {
  const base = locale === "ja" ? ja : en;
  return { ...base, games: gameMessagesFor(locale) };
}

const i18n = createI18n<[MessageSchema], Locale>({
  legacy: false, // Use Composition API
  // 設定画面などで保存した言語（無ければブラウザの言語）で起動する
  locale: initialLocale(),
  fallbackLocale: "en",
  messages: {
    en: messagesFor("en"),
    ja: messagesFor("ja"),
  },
});

// 後から登録された拡張機能（サーバーから読み込んだバンドル）・現行が切り替わった版の文言を games.<type> の下に入れる。
// 作成済みの部屋のために読み込んだ古い版の文言では上書きしない
onExtensionRegistered((ext) => {
  if (!isCurrentExtension(ext)) return;
  for (const locale of ["en", "ja"] as const) {
    i18n.global.mergeLocaleMessage(locale, {
      games: { [ext.type]: extensionMessages(ext, locale) },
    });
  }
});

export default i18n;
