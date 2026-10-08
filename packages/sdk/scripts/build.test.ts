// 公開用のビルド（scripts/build.ts）: 出力が公開名のパッケージとして単体で動くこと。
// ワークスペースの名前（@engine/sdk）への import が残っていないこと、exports が公開エントリだけであること、
// 各エントリがファイルとして読み込めることを確かめる（tsc を 1 回走らせるので数秒かかる）
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { SDK_PACKAGE_NAME, SDK_PUBLIC_ENTRIES, SDK_VERSION } from "@engine/sdk/extension/bundle";
import { buildSdk } from "@engine/sdk/scripts/build";

// packages/sdk の下に出す（vue / three を packages/sdk/node_modules から解決できるように）
const OUT = join(import.meta.dir, "..", ".build-test");

interface ExportTarget {
  types: string;
  import: string;
}

let packageJson: Record<string, unknown>;

beforeAll(async () => {
  ({ packageJson } = await buildSdk(OUT));
}, 60_000);

afterAll(async () => {
  await rm(OUT, { recursive: true, force: true });
});

describe("SDK の公開用のビルド", () => {
  it("公開名・SDK_VERSION・MIT・GitHub Packages の package.json を作る", () => {
    expect(packageJson).toMatchObject({
      name: SDK_PACKAGE_NAME,
      version: SDK_VERSION,
      license: "MIT",
      type: "module",
      publishConfig: { registry: "https://npm.pkg.github.com" },
    });
  });

  it("exports は公開エントリ（ホストが提供するもの）だけ", () => {
    const keys = Object.keys(packageJson.exports as object).filter((k) => k !== "./package.json");
    expect(keys.sort()).toEqual(SDK_PUBLIC_ENTRIES.map((e) => (e === "" ? "." : `./${e}`)).sort());
  });

  it("ワークスペースの名前への import が残っていない", async () => {
    const files = (await readdir(OUT, { recursive: true })).filter((f) => /\.(js|d\.ts)$/.test(f));
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const code = await readFile(join(OUT, file), "utf8");
      expect(code).not.toMatch(/(from\s*|import\s*\(\s*|import\s+)["']@engine\/sdk/);
    }
    // テスト・雛形・ビルドスクリプトは含めない
    expect(files.some((f) => /test|templates|scripts/.test(f))).toBe(false);
  });

  it("型のコメント（作者がエディタで読む）は公開名で書かれている", async () => {
    const types = (await readdir(OUT, { recursive: true })).filter((f) => f.endsWith(".d.ts"));
    for (const file of types) {
      const comments = (await readFile(join(OUT, file), "utf8"))
        .split("\n")
        .filter((line) => /^\s*(\/\*\*|\*|\/\/)/.test(line));
      for (const line of comments) expect(line).not.toContain("@engine/");
    }
  });

  it("各エントリの .js を読み込め、.d.ts がある", async () => {
    for (const target of Object.values(packageJson.exports as Record<string, unknown>)) {
      if (typeof target === "string") continue;
      const { types, import: js } = target as ExportTarget;
      expect(await readFile(join(OUT, types), "utf8")).toBeTruthy();
      const mod = (await import(pathToFileURL(join(OUT, js)).href)) as Record<string, unknown>;
      expect(Object.keys(mod).length).toBeGreaterThan(0);
    }
  });

  it("README と LICENSE を置く", async () => {
    expect(await readFile(join(OUT, "LICENSE"), "utf8")).toContain("MIT License");
    expect(await readFile(join(OUT, "CHANGELOG.md"), "utf8")).toContain("## [");
    expect(await readFile(join(OUT, "README.md"), "utf8")).toContain(SDK_PACKAGE_NAME);
  });
});
