import { describe, expect, it } from "bun:test";
import { createRequire } from "node:module";
import { join } from "node:path";
import { gameRegistry } from "@engine/extension-host";
import { runGameConformance } from "@engine/shared/conformance/gameConformance";
import { checkMessageSyntax, messageSyntaxErrors } from "@engine/shared/conformance/messageSyntax";

describe("messageSyntaxErrors（vue-i18n と同じ構文の検査）", () => {
  it("埋め込み・リンク・複数形・エスケープは正しい", () => {
    for (const ok of [
      "{name} の番です",
      "@:games.x.name",
      "勝ち | 負け",
      "{'@'} {'{'}x{'}'}",
      "100%",
    ]) {
      expect(messageSyntaxErrors(ok)).toEqual([]);
    }
  });

  it("`@` や `{}` をそのまま書くと誤り（表示するときに vue-i18n が例外を投げる）", () => {
    expect(messageSyntaxErrors("mail@example.com").length).toBeGreaterThan(0);
    expect(messageSyntaxErrors("集合 {a, b}").length).toBeGreaterThan(0);
  });
});

describe("checkMessageSyntax", () => {
  it("盤面の文言は入れ子・配列の中まで見て、ロケールとパスを返す", () => {
    const problems = checkMessageSyntax({
      en: { name: "Game", board: { contact: "a@b.c", list: ["ok", "{x, y}"] } },
      ja: { name: "ゲーム", board: { contact: "{'@'}" } },
    });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toStartWith("en: board.contact: ");
    expect(problems[1]).toStartWith("en: board.list.1: ");
  });

  it("ホストが生の文字列として読む部分（rules・ヘルプ・options）は見ない", () => {
    const raw = "mail@example.com {a, b}";
    expect(
      checkMessageSyntax({
        en: {
          name: "Game",
          rules: raw,
          tabs: { basics: { label: raw, content: raw } },
          glossary: { x: { term: raw, body: raw } },
          tutorials: { t: { title: raw, steps: { a: raw } } },
          roomRules: { r: raw },
          rejections: { CODE: raw },
          options: { size: { label: raw } },
        },
      }),
    ).toEqual([]);
  });

  it("適合性テストの messageSyntax の項目になる（文言を持つ拡張機能だけ）", () => {
    const def = gameRegistry.getDefinition("tictactoe")!;
    const withMessages = (board: string) => ({
      ...def,
      ui: {
        category: "Board Games",
        messages: { en: { name: "X", description: "Y", board: { a: board } } },
      },
    });
    const bad = runGameConformance(withMessages("mail@example.com"), { maxSteps: 4 });
    const check = bad.checks.find((c) => c.name === "messageSyntax");
    expect(check?.ok).toBe(false);
    expect(check?.detail).toContain("en: board.a: ");
    expect(check?.detail).toContain("{'@'}");
    expect(bad.ok).toBe(false);

    const good = runGameConformance(withMessages("{'@'}"), { maxSteps: 4 });
    expect(good.checks.find((c) => c.name === "messageSyntax")?.ok).toBe(true);
    // ルールだけの定義（画面の定義を持たない）には項目を出さない
    const rulesOnly = runGameConformance(Object.assign({}, def, { ui: undefined }), {
      maxSteps: 4,
    });
    expect(rulesOnly.checks.some((c) => c.name === "messageSyntax")).toBe(false);
  });
});

describe("@intlify/message-compiler の版", () => {
  it("フロントの vue-i18n と同じ版（違うと、検査を通った文言がホストで読めないことがある）", () => {
    const fromShared = createRequire(join(import.meta.dir, "..", "package.json"));
    const fromFrontend = createRequire(
      join(import.meta.dir, "..", "..", "..", "apps", "frontend", "package.json"),
    );
    const compiler = fromShared("@intlify/message-compiler/package.json") as { version: string };
    const vueI18n = fromFrontend("vue-i18n/package.json") as { version: string };
    expect(compiler.version).toBe(vueI18n.version);
  });
});
