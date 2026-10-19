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

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** b を a に重ねる（入れ子のオブジェクトは中まで） */
function deepMerge(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const prev = out[key];
    out[key] = isRecord(prev) && isRecord(value) ? deepMerge(prev, value) : value;
  }
  return out;
}

/**
 * 盤面の iframe に渡す文言の木（今の言語の文言に、無い言葉を既定の言語 en で埋めたもの）。
 * iframe の中の盤面は自分の vue-i18n をこれで作るので、ホストと同じキーで同じ文言が読める
 */
export function boardMessagesFor(locale: string): Record<string, unknown> {
  const fallback = i18n.global.getLocaleMessage("en") as Record<string, unknown>;
  if (locale === "en") return fallback;
  return deepMerge(
    fallback,
    i18n.global.getLocaleMessage(locale as Locale) as Record<string, unknown>,
  );
}

export default i18n;
