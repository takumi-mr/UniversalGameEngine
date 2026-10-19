// packages/shared/conformance/messageSyntax.ts
//
// ゲームの文言（ui.messages）のうち、ホストが vue-i18n の t で読むものが、vue-i18n のメッセージ構文として正しいかの検査。
// 盤面の文言（Vue の盤面の useI18n・フレームワークを使わない盤面の ctx.i18n.t / React の useBoardI18n）・ゲームの名前と説明・
// 解析の指標の名前は vue-i18n が読むので、`@`（リンク）・`{` `}`（埋め込み）を文字として書くと、表示するときに例外になる
// （盤面が描けなくなる）。`|` は複数形の区切りとして解釈される（例外にはならないので、ここでは見ない）。
// 文字として出すには `{'@'}` / `{'{'}` / `{'}'}` / `{'|'}` と書く。
// ホストが生の文字列として読む（vue-i18n を通さない）部分は対象外: ルールの説明（rules）・ヘルプ（tabs / glossary /
// tutorials / roomRules / rejections）・部屋作成画面の入力欄（options）。
//
// 構文の解析は vue-i18n と同じ @intlify/message-compiler（フロントの vue-i18n と同じ版に固定する。messageSyntax.test.ts が照合する）で行う。
// Vue には依存しない。
import { baseCompile } from "@intlify/message-compiler";

/** ホストが vue-i18n を通さず生の文字列として読む、ゲームの文言の最上位のキー */
export const PLAIN_TEXT_MESSAGE_KEYS: ReadonlySet<string> = new Set([
  "rules",
  "tabs",
  "glossary",
  "tutorials",
  "roomRules",
  "rejections",
  "options",
]);

/** 1 つの文言の構文の誤り（無ければ空） */
export function messageSyntaxErrors(source: string): string[] {
  const errors: string[] = [];
  baseCompile(source, { jit: true, onError: (err) => errors.push(err.message) });
  return errors;
}

/** 文言の木（ロケール → ゲームの文言）のうち、vue-i18n が読むものの構文の誤り（`<locale>: <path>: <誤り>`） */
export function checkMessageSyntax(messages: Readonly<Record<string, unknown>>): string[] {
  const problems: string[] = [];
  const visit = (value: unknown, path: string[], locale: string) => {
    if (typeof value === "string") {
      const errors = messageSyntaxErrors(value);
      if (errors.length > 0) problems.push(`${locale}: ${path.join(".")}: ${errors[0]}`);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => visit(v, [...path, String(i)], locale));
      return;
    }
    if (typeof value === "object" && value !== null) {
      for (const [key, v] of Object.entries(value)) {
        if (path.length === 0 && PLAIN_TEXT_MESSAGE_KEYS.has(key)) continue;
        visit(v, [...path, key], locale);
      }
    }
  };
  for (const [locale, tree] of Object.entries(messages)) visit(tree, [], locale);
  return problems;
}
