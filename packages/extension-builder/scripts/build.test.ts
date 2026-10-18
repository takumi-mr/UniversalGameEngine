// 公開用のビルド（scripts/build.ts）: 出力がワークスペースに頼らずに動くこと。
// ワークスペースのコードを同梱していること（@engine/... の import が残っていない）、外部の依存と package.json、
// 雛形（全部）のコピー、まとめた CLI が --version と init を実行できることを確かめる
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { SDK_PACKAGE_NAME } from "@engine/sdk/extension/bundle";
import { buildBuilder } from "@engine/extension-builder/scripts/build";
import {
  BUILDER_PACKAGE_NAME,
  BUILDER_VERSION,
  listTemplates,
  templateSourceFiles,
} from "@engine/extension-builder/init";

// packages/extension-builder の下に出す（外部の依存（vite など）を node_modules から解決できるように）
const OUT = join(import.meta.dir, "..", ".build-test");

let packageJson: Record<string, unknown>;
let tmp: string;

beforeAll(async () => {
  ({ packageJson } = await buildBuilder(OUT));
  tmp = await mkdtemp(join(tmpdir(), "uge-builder-dist-"));
  // プレイグラウンド（Vue・Vuetify を含む静的ページ）のビルドに時間がかかる
}, 180_000);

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
      bin: { "uge-ext": "cli.js" },
      publishConfig: { registry: "https://npm.pkg.github.com" },
    });
    expect(Object.keys(packageJson.dependencies as object).sort()).toEqual(
      ["@babel/parser", "@vitejs/plugin-vue", "es-module-lexer", "fflate", "vite", "zod"].sort(),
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

  it("テストの道具（./testing）を型つきで公開し、型は SDK の公開名だけを参照する", async () => {
    expect(packageJson.exports).toMatchObject({
      "./testing": { types: "./testing.d.ts", default: "./testing.js" },
    });
    const types = await readFile(join(OUT, "testing.d.ts"), "utf8");
    expect(types).toContain(`from "${SDK_PACKAGE_NAME}"`);
    expect(types).toContain("export declare function createTestMatch");
    expect(types).not.toContain("@engine/");
    const testing = (await import(join(OUT, "testing.js"))) as Record<string, unknown>;
    expect(typeof testing.createTestMatch).toBe("function");
  });

  it("uge-ext dev のプレイグラウンド（静的ページ）を同梱している", async () => {
    const html = await readFile(join(OUT, "playground-dist", "index.html"), "utf8");
    expect(html).toContain('<div id="app">');
    expect(
      (await readdir(join(OUT, "playground-dist", "assets"))).some((f) => f.endsWith(".js")),
    ).toBe(true);
  });

  it("init に使う雛形（全部）と README・LICENSE がある", async () => {
    const sources = await listTemplates(join(import.meta.dir, "..", "..", "sdk", "templates"));
    const bundled = await listTemplates(join(OUT, "templates"));
    expect(bundled.map((t) => t.manifest)).toEqual(sources.map((t) => t.manifest));
    for (const { manifest } of sources) {
      // サブディレクトリ（puzzles/ など）の中のファイルも数える。区切りは / にそろえる
      const root = join(OUT, "templates", manifest.id);
      const copied = (await readdir(root, { recursive: true, withFileTypes: true }))
        .filter((e) => e.isFile())
        .map((e) => relative(root, join(e.parentPath, e.name)).replaceAll("\\", "/"));
      expect(copied.sort()).toEqual(templateSourceFiles(manifest).sort());
    }
    expect(await readFile(join(OUT, "README.md"), "utf8")).toContain(BUILDER_PACKAGE_NAME);
    expect(await readFile(join(OUT, "LICENSE"), "utf8")).toContain("MIT License");
    expect(await readFile(join(OUT, "CHANGELOG.md"), "utf8")).toContain("## [");
  });

  it("まとめた CLI が --version と init を実行できる（雛形は同梱したものを使う）", async () => {
    const version = runCli("--version");
    expect(version.code).toBe(0);
    expect(version.out.trim()).toBe(BUILDER_VERSION);

    const dir = join(tmp, "my-game");
    const init = runCli("init", dir, "--type", "my_game");
    expect(init.code).toBe(0);
    expect(await readFile(join(dir, "src", "index.ts"), "utf8")).toContain('type: "my_game"');

    const cards = join(tmp, "my-cards");
    expect(runCli("init", cards, "--template", "cards").code).toBe(0);
    expect(await readFile(join(cards, "src", "determinizer.ts"), "utf8")).toContain(
      "MyCardsDeterminizer",
    );
    const list = runCli("init", "--list-templates");
    expect(list.code).toBe(0);
    expect(list.out).toContain("basic");
    expect(list.out).toContain("cards");

    const bad = runCli("frobnicate");
    expect(bad.code).toBe(2);
  });
});
