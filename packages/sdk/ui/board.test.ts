import { describe, expect, it } from "bun:test";
import { guardBoardTranslate } from "@engine/sdk/ui/board";

describe("guardBoardTranslate", () => {
  it("読める文言はそのまま返す", () => {
    const t = guardBoardTranslate((key, params) => `${key}:${String(params.n ?? "")}`);
    expect(t("a", { n: 1 })).toBe("a:1");
    expect(t("b")).toBe("b:");
  });

  it("例外を投げる文言はキーを返し、キーごとに 1 回だけ警告する", () => {
    const warnings: string[] = [];
    const t = guardBoardTranslate(
      (key) => {
        if (key.startsWith("bad")) throw new Error("Invalid linked format");
        return key.toUpperCase();
      },
      (message) => warnings.push(message),
    );
    expect(t("bad.one")).toBe("bad.one");
    expect(t("bad.one")).toBe("bad.one");
    expect(t("bad.two")).toBe("bad.two");
    expect(t("ok")).toBe("OK");
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('"bad.one"');
    expect(warnings[0]).toContain("{'@'}");
  });
});
