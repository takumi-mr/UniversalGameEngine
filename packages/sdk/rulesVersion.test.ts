import { describe, expect, test } from "bun:test";
import { isRulesVersionCompatible, LEGACY_RULES_VERSION, parseRulesVersion } from "@engine/sdk";

describe("rulesVersion", () => {
  test("semver を解釈する（不正な形式は null）", () => {
    expect(parseRulesVersion("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parseRulesVersion("2.0.0-beta.1")).toEqual({ major: 2, minor: 0, patch: 0 });
    expect(parseRulesVersion("1.2")).toBeNull();
    expect(parseRulesVersion("v1.2.3")).toBeNull();
    expect(parseRulesVersion("01.2.3")).toBeNull();
  });

  test("メジャーが同じなら互換、違えば非互換", () => {
    expect(isRulesVersionCompatible("1.0.0", "1.4.2")).toBe(true);
    expect(isRulesVersionCompatible("1.4.2", "1.0.0")).toBe(true);
    expect(isRulesVersionCompatible("1.9.9", "2.0.0")).toBe(false);
    expect(isRulesVersionCompatible("2.0.0", "1.0.0")).toBe(false);
  });

  test("0.x は MINOR が破壊的変更の単位", () => {
    expect(isRulesVersionCompatible("0.3.0", "0.3.5")).toBe(true);
    expect(isRulesVersionCompatible("0.3.0", "0.4.0")).toBe(false);
  });

  test("バージョンの無い記録は LEGACY_RULES_VERSION とみなす", () => {
    expect(LEGACY_RULES_VERSION).toBe("1.0.0");
    expect(isRulesVersionCompatible(undefined, "1.2.0")).toBe(true);
    expect(isRulesVersionCompatible(undefined, "2.0.0")).toBe(false);
  });

  test("形式が不正なら非互換", () => {
    expect(isRulesVersionCompatible("latest", "1.0.0")).toBe(false);
    expect(isRulesVersionCompatible("1.0.0", "x")).toBe(false);
  });
});
