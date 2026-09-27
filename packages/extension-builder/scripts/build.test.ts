// 公開用のビルド（scripts/build.ts）: 出力がワークスペースに頼らずに動くこと。
// ワークスペースのコードを同梱していること（@engine/... の import が残っていない）、外部の依存と package.json、
// 雛形のコピー、まとめた CLI が --version と init を実行できることを確かめる
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SDK_PACKAGE_NAME } from "@engine/sdk/extension/bundle";
import { buildBuilder } from "@engine/extension-builder/scripts/build";
import {
  BUILDER_PACKAGE_NAME,
  BUILDER_VERSION,
  TEMPLATE_FILES,
} from "@engine/extension-builder/init";

// packages/extension-builder の下に出す（外部の依存（vite など）を node_modules から解決できるように）
const OUT = join(import.meta.dir, "..", ".build-test");

let packageJson: Record<string, unknown>;
let tmp: string;

beforeAll(async () => {
  ({ packageJson } = await buildBuilder(OUT));
  tmp = await mkdtemp(join(tmpdir(), "uge-builder-dist-"));
}, 60_000);

afterAll(async () => {
  await rm(OUT, { recursive: true, force: true });
  await rm(tmp, { recursive: true, force: true });
});

const runCli = (...args: string[]) => {
  const result = Bun.spawnSync([process.execPath, join(OUT, "cli.js"), ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode,
    out: result.stdout.toString(),
    err: result.stderr.toString(),
  };
};

describe("ビルダーの公開用のビルド", () => {
  it("公開名・版・bin・MIT・GitHub Packages、SDK と vue は peer", () => {
    expect(packageJson).toMatchObject({
      name: BUILDER_PACKAGE_NAME,
      version: BUILDER_VERSION,
      license: "MIT",
      bin: { "uge-ext": "./cli.js" },
      publishConfig: { registry: "https://npm.pkg.github.com" },
    });
    expect(Object.keys(packageJson.dependencies as object).sort()).toEqual(
      ["@vitejs/plugin-vue", "es-module-lexer", "fflate", "vite", "zod"].sort(),
    );
    expect(Object.keys(packageJson.peerDependencies as object).sort()).toEqual(
      [SDK_PACKAGE_NAME, "vue"].sort(),
    );
  });

  it("ワークスペースのコード（@engine/...）を同梱している", async () => {
    const files = (await readdir(OUT, { recursive: true })).filter((f) => f.endsWith(".js"));
    for (const file of files) {
      const code = await readFile(join(OUT, file), "utf8");
      expect(code).not.toMatch(/(from\s*|import\s*\(\s*)["']@engine\//);
    }
    expect((await readFile(join(OUT, "cli.js"), "utf8")).startsWith("#!/usr/bin/env node\n")).toBe(
      true,
    );
  });

  it("init に使う雛形と README・LICENSE がある", async () => {
    expect((await readdir(join(OUT, "template"))).sort()).toEqual([...TEMPLATE_FILES].sort());
    expect(await readFile(join(OUT, "README.md"), "utf8")).toContain(BUILDER_PACKAGE_NAME);
    expect(await readFile(join(OUT, "LICENSE"), "utf8")).toContain("MIT License");
  });

  it("まとめた CLI が --version と init を実行できる（雛形は同梱したものを使う）", async () => {
    const version = runCli("--version");
    expect(version.code).toBe(0);
    expect(version.out.trim()).toBe(BUILDER_VERSION);

    const dir = join(tmp, "my-game");
    const init = runCli("init", dir, "--type", "my_game");
    expect(init.code).toBe(0);
    expect(await readFile(join(dir, "src", "index.ts"), "utf8")).toContain('type: "my_game"');

    const bad = runCli("frobnicate");
    expect(bad.code).toBe(2);
  });
});
