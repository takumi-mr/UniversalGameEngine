import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import {
  hasIsolatedBrowserEntry,
  BUNDLE_FORMAT,
  SDK_VERSION,
  isSafeBundlePath,
  isSdkCompatible,
  isSharedModuleId,
  parseExtensionManifest,
  type ExtensionManifest,
} from "@engine/sdk/extension/bundle";

const valid = {
  format: BUNDLE_FORMAT,
  id: "@example/ext-nim",
  version: "1.0.0",
  sdk: SDK_VERSION,
  entry: "index.js",
  serverEntry: "server/index.js",
  styles: ["index.css"],
  games: [{ type: "nim", version: "1.0.0", name: "Nim" }],
  files: { "index.js": "a".repeat(64) },
} satisfies ExtensionManifest;

describe("SDK_VERSION", () => {
  it("package.json の version と一致する（バンドルとホストの互換判定に使うため）", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };
    expect(SDK_VERSION).toBe(pkg.version);
  });
});

describe("isSdkCompatible", () => {
  it("メジャーが同じで、ホストが同じか新しければ動かせる", () => {
    expect(isSdkCompatible("1.2.0", "1.2.0")).toBe(true);
    expect(isSdkCompatible("1.2.0", "1.3.1")).toBe(true);
    expect(isSdkCompatible("1.2.3", "1.2.4")).toBe(true);
  });

  it("バンドルの方が新しい・メジャーが違う・0.x でマイナーが違うものは動かせない", () => {
    expect(isSdkCompatible("1.3.0", "1.2.9")).toBe(false);
    expect(isSdkCompatible("1.2.1", "1.2.0")).toBe(false);
    expect(isSdkCompatible("2.0.0", "1.9.0")).toBe(false);
    expect(isSdkCompatible("0.1.0", "0.2.0")).toBe(false);
    expect(isSdkCompatible("0.1.0", "0.1.5")).toBe(true);
    expect(isSdkCompatible("x", "1.0.0")).toBe(false);
  });
});

describe("isSafeBundlePath", () => {
  it.each(["index.js", "chunks/a-1.js", "server/index.js"])("%s は通す", (p) => {
    expect(isSafeBundlePath(p)).toBe(true);
  });
  it.each([
    "",
    "/etc/passwd",
    "../x.js",
    "a/../../x.js",
    "a//b.js",
    "C:/x.js",
    "a\\b.js",
    "./a.js",
  ])("%s は拒否する", (p) => {
    expect(isSafeBundlePath(p)).toBe(false);
  });
});

describe("isSharedModuleId", () => {
  it("SDK の公開エントリと共有ライブラリだけ", () => {
    expect(isSharedModuleId("@engine/sdk")).toBe(true);
    expect(isSharedModuleId("@engine/sdk/ui/GameUI")).toBe(true);
    expect(isSharedModuleId("vue")).toBe(true);
    expect(isSharedModuleId("@engine/sdk/GameRules")).toBe(false);
    expect(isSharedModuleId("lodash")).toBe(false);
  });
});

describe("parseExtensionManifest", () => {
  it("正しい manifest を通す", () => {
    expect(parseExtensionManifest(valid)).toEqual(valid);
  });

  it("古い形式 1（ブラウザ向けのエントリがページの Vue を借りる）も読める。iframe で読めるのは形式 2 から", () => {
    const legacy = parseExtensionManifest({ ...valid, format: 1 });
    expect(legacy.format).toBe(1);
    expect(hasIsolatedBrowserEntry(legacy)).toBe(false);
    expect(hasIsolatedBrowserEntry(parseExtensionManifest(valid))).toBe(true);
  });

  it("styles / files は省略できる", () => {
    const { styles: _s, files: _f, ...rest } = valid;
    expect(parseExtensionManifest(rest)).toMatchObject({ styles: [], files: {} });
  });

  it.each([
    ["知らない形式のバージョン", { format: 3 }],
    ["形式のバージョンが数でない", { format: "2" }],
    ["id なし", { id: "" }],
    ["version が semver でない", { version: "latest" }],
    ["エントリがバンドルの外", { entry: "../evil.js" }],
    ["サーバー向けのエントリがない", { serverEntry: undefined }],
    ["スタイルが絶対パス", { styles: ["/x.css"] }],
    ["ゲームが空", { games: [] }],
    ["ゲームの項目不足", { games: [{ type: "nim" }] }],
    ["ハッシュが不正", { files: { "index.js": "zz" } }],
    ["ファイルのパスが不正", { files: { "../x": "a".repeat(64) } }],
  ])("%s は拒否する", (_label, patch) => {
    expect(() => parseExtensionManifest({ ...valid, ...patch })).toThrow("[manifest]");
  });
});
