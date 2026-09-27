// インストール済みの拡張機能が、ホストとの契約（GameDefinition / 画面定義）を満たしているか。
// 各ゲームのルールの振る舞いは同じディレクトリの他の適合性テスト（actionSchema / determinism など）が見る。
import { describe, expect, it } from "bun:test";
import { gameRegistry, installedExtensions } from "@engine/extension-host";
import { parseRulesVersion } from "@engine/sdk";

describe("インストール済みの拡張機能", () => {
  it("すべて gameRegistry に登録されている（type の重複なし）", () => {
    const types = installedExtensions.map((ext) => ext.type);
    expect(new Set(types).size).toBe(types.length);
    for (const type of types) expect(gameRegistry.getDefinition(type)).toBeDefined();
  });

  it.each(installedExtensions.map((ext) => [ext.type, ext] as const))(
    "%s: version は semver、人数は 1 以上で min <= max",
    (_type, ext) => {
      expect(parseRulesVersion(ext.version)).not.toBeNull();
      expect(ext.minPlayers).toBeGreaterThanOrEqual(1);
      expect(ext.minPlayers).toBeLessThanOrEqual(ext.maxPlayers);
    },
  );

  it.each(installedExtensions.filter((ext) => ext.ui).map((ext) => [ext.type, ext] as const))(
    "%s: 画面を持つなら ja / en の名前と説明がある（ロビーに出すため）",
    (_type, ext) => {
      for (const locale of ["ja", "en"]) {
        const messages = ext.ui?.messages?.[locale];
        expect(messages?.name).toBeTruthy();
        expect(messages?.description).toBeTruthy();
      }
    },
  );

  it.each(
    installedExtensions.filter((ext) => ext.createOptions).map((ext) => [ext.type, ext] as const),
  )("%s: 作成時オプションは不正な値を通さない", (_type, ext) => {
    for (const validate of Object.values(ext.createOptions ?? {})) {
      for (const bad of [undefined, null, "x".repeat(10_000), { __proto__: {} }, Number.NaN]) {
        expect(validate(bad)).toBeUndefined();
      }
    }
  });
});
