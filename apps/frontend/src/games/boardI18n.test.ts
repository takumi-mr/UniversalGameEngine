// フレームワークを使わない盤面（React・Canvas）の文言 ctx.i18n.t は、ホストの vue-i18n で読む（boardI18nFromVue）。
// vue-i18n の構文として読めない文言（`@` をそのまま書いたなど）でも、例外で盤面が落ちずにキーが返ることを確かめる
import { describe, expect, it, vi } from "vitest";
import { createI18n } from "vue-i18n";
import { boardI18nFromVue } from "@engine/sdk/vue";

describe("boardI18nFromVue（ホストの vue-i18n で読む BoardI18n）", () => {
  it("読めない文言はキーを返し、読める文言は params を埋める", () => {
    const i18n = createI18n({
      legacy: false,
      locale: "en",
      missingWarn: false,
      messages: {
        en: {
          g: { turn: "{name}'s turn", mail: "mail@example.com", escaped: "mail{'@'}example.com" },
        },
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const board = boardI18nFromVue(i18n.global.locale, (key, params) => i18n.global.t(key, params));
    expect(board.t("g.turn", { name: "Alice" })).toBe("Alice's turn");
    expect(board.t("g.escaped")).toBe("mail@example.com");
    expect(() => board.t("g.mail")).not.toThrow();
    expect(board.t("g.mail")).toBe("g.mail");
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
