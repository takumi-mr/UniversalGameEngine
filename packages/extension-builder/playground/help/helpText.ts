// packages/extension-builder/playground/help/helpText.ts
//
// ヘルプの文言（ui.messages の games.<type> の下。形は @engine/sdk/ui/help の冒頭のコメント）を生の文字列で読む。
// ホスト（apps/frontend/src/help/helpMessages.ts）と同じく、本文は Markdown（表の `|`・`{}` を含む）なので
// vue-i18n のメッセージ構文で解釈させない。埋め込み（`{name}`）はここで行う。今のロケールに無ければ en を読む。
import type { MessageParams } from "@engine/sdk";
import type { AnyGameExtension } from "@engine/sdk/ui";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `{name}` を params の値で置き換える（無い名前・undefined の項目はそのまま） */
export function interpolate(text: string, params?: MessageParams): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) => {
    const value = params[name];
    return value === undefined ? m : String(value);
  });
}

export interface GlossaryEntry {
  id: string;
  term: string;
  reading?: string;
  body: string;
}

/** 拡張機能 1 つの、あるロケールのヘルプの文言を読む道具 */
export function helpTextOf(ext: AnyGameExtension, locale: string) {
  const messages = (ext.ui?.messages ?? {}) as Record<string, unknown>;
  const raw = (path: string): unknown => {
    const keys = path.split(".").filter(Boolean);
    for (const l of [locale, "en"]) {
      let v: unknown = messages[l];
      for (const k of keys) v = isRecord(v) ? v[k] : undefined;
      if (v !== undefined) return v;
    }
    return undefined;
  };
  const text = (path: string, params?: MessageParams): string | undefined => {
    const v = raw(path);
    return typeof v === "string" ? interpolate(v, params) : undefined;
  };
  const record = (path: string): Record<string, unknown> => {
    const v = raw(path);
    return isRecord(v) ? v : {};
  };
  const glossary = (): GlossaryEntry[] =>
    Object.entries(record("glossary")).flatMap(([id, v]) =>
      isRecord(v) && typeof v.term === "string" && typeof v.body === "string"
        ? [
            {
              id,
              term: v.term,
              reading: typeof v.reading === "string" ? v.reading : undefined,
              body: v.body,
            },
          ]
        : [],
    );
  return { raw, text, record, glossary };
}

export type HelpText = ReturnType<typeof helpTextOf>;
