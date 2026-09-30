// apps/frontend/src/help/helpMessages.ts
//
// ヘルプの文言（`games.<type>.` の下。形は @engine/sdk/ui/help）を読む。
// 本文は Markdown（表の `|`・`{}` を含む）なので、vue-i18n のメッセージ構文（`|` は複数形、`{x}` は埋め込み、
// `@:` はリンク）で解釈させず、ロケールの生の文字列を読む。埋め込み（`{name}`）はここで行う。
// 今のロケールに無ければフォールバックの en を読む。
import { useI18n } from "vue-i18n";
import { gameRegistry } from "@engine/extension-host";
import type { AnyGameDefinition, BaseGameState } from "@engine/sdk";
import type { AnyGameHelp } from "@engine/sdk/ui";
import { getGameUI } from "@/games/registry";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `{name}` を params の値で置き換える（無い名前はそのまま） */
export function interpolate(text: string, params?: Record<string, string | number>): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}

/** 用語集の 1 項目 */
export interface GlossaryEntry {
  gameType: string;
  id: string;
  term: string;
  reading?: string;
  body: string;
}

export function useHelpMessages() {
  const { locale, getLocaleMessage } = useI18n();

  /** `games.<type>.<path>` の生の値。今のロケール → en の順に探す */
  const raw = (gameType: string, path: string): unknown => {
    const keys = ["games", gameType, ...path.split(".").filter(Boolean)];
    for (const l of [locale.value, "en"]) {
      let v: unknown = getLocaleMessage(l);
      for (const k of keys) v = isRecord(v) ? v[k] : undefined;
      if (v !== undefined) return v;
    }
    return undefined;
  };

  const text = (
    gameType: string,
    path: string,
    params?: Record<string, string | number>,
  ): string | undefined => {
    const v = raw(gameType, path);
    return typeof v === "string" ? interpolate(v, params) : undefined;
  };

  const record = (gameType: string, path: string): Record<string, unknown> => {
    const v = raw(gameType, path);
    return isRecord(v) ? v : {};
  };

  const glossary = (gameType: string): GlossaryEntry[] =>
    Object.entries(record(gameType, "glossary")).flatMap(([id, v]) =>
      isRecord(v) && typeof v.term === "string" && typeof v.body === "string"
        ? [
            {
              gameType,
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

/** ヘルプを持つゲームのルール定義と ui.help（無ければ undefined） */
export function helpDefinition(
  gameType: string,
  rulesVersion?: string,
): { def: AnyGameDefinition; help: AnyGameHelp | undefined } | undefined {
  const def = rulesVersion
    ? gameRegistry.resolveDefinition(gameType, rulesVersion)
    : gameRegistry.getDefinition(gameType);
  if (!def) return undefined;
  return { def, help: (getGameUI(gameType, rulesVersion) ?? getGameUI(gameType))?.help };
}

/** 部屋の状態から「この部屋のルール」を作る（ui.help.roomRules）。作れなければ空 */
export function roomRulesFor(
  help: AnyGameHelp | undefined,
  state: BaseGameState | null | undefined,
): { key: string; params?: Record<string, string | number> }[] {
  if (!help?.roomRules || !state) return [];
  try {
    return help.roomRules(state);
  } catch (err) {
    // マスク済みの状態で読めない項目があっても、ヘルプの残りは出す
    console.warn("[help] roomRules failed:", err);
    return [];
  }
}
