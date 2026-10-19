// ビルダー: 拡張機能をバンドルにし、ホストと同じ手順（loadExtensionBundle）で読み込めること。
// 題材は SDK の雛形（石取り。Vue の盤面・効果音・スタイルあり）と、Node の組み込みを使う（ので断る）テスト用の拡張機能。
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SDK_VERSION, type ExtensionManifest } from "@engine/sdk/extension/bundle";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { loadExtensionBundle } from "@engine/sdk/extension/loader";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import template from "@engine/sdk/templates/game-extension/index";
import { buildExtension } from "@engine/extension-builder/build";

const TEMPLATE_DIR = fileURLToPath(new URL("../sdk/templates/game-extension", import.meta.url));
const FIXTURE_DIR = fileURLToPath(new URL("./__fixtures__/node-builtin", import.meta.url));
const REACT_TEMPLATE_DIR = fileURLToPath(new URL("../sdk/templates/react", import.meta.url));
const ASSETS_FIXTURE_DIR = fileURLToPath(new URL("./__fixtures__/assets", import.meta.url));

let work: string;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "uge-ext-build-"));
});
afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

async function loadBuilt(outDir: string, target: "server" | "browser") {
  const manifest: unknown = JSON.parse(await readFile(join(outDir, "manifest.json"), "utf8"));
  return loadExtensionBundle({
    manifest,
    target,
    importEntry: (path) => import(pathToFileURL(join(outDir, path)).href),
  });
}

/** 着席 → 開始 → 合法手を順に選んで最後まで進め、各手のハッシュを返す */
function playout(ext: AnyGameExtension): string[] {
  const players = ["alice", "bob"];
  const engine = new UniversalEngine(ext.ruleset, { clientSeed: "c", serverSeed: "s" });
  for (const playerId of players) engine.dispatch({ type: "JOIN", playerId });
  engine.dispatch({ type: "START", playerId: "alice" });
  const hashes: string[] = [];
  for (let step = 0; step < 50 && engine.getState().status !== "FINISHED"; step++) {
    const pid = engine.getState().activePlayers?.[0];
    if (!pid) break;
    const legal = engine.getLegalActions(pid);
    if (legal.length === 0) break;
    engine.dispatch(legal[step % legal.length]!);
    hashes.push(engine.getState().hash ?? "");
  }
  return hashes;
}

describe("buildExtension（SDK の雛形）", () => {
  let outDir: string;
  let manifest: ExtensionManifest;

  beforeAll(async () => {
    ({ outDir, manifest } = await buildExtension({
      root: TEMPLATE_DIR,
      outDir: join(work, "nim"),
    }));
  }, 60_000);

  it("manifest に拡張機能・ゲーム・エントリ・スタイルを書く", () => {
    expect(manifest).toMatchObject({
      id: "@example/ext-nim",
      version: "1.0.0",
      sdk: SDK_VERSION,
      entry: "index.js",
      serverEntry: "server/index.js",
      styles: ["index.css"],
      games: [{ type: "nim_template", version: template.version, name: template.name }],
    });
  });

  it("files には manifest 以外の全ファイルの SHA-256 が入る", async () => {
    const all = (await readdir(outDir, { recursive: true, withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) =>
        join(e.parentPath, e.name)
          .slice(outDir.length + 1)
          .replaceAll("\\", "/"),
      )
      .filter((f) => f !== "manifest.json")
      .sort();
    expect(Object.keys(manifest.files).sort()).toEqual(all);
    for (const [file, hash] of Object.entries(manifest.files)) {
      const actual = createHash("sha256")
        .update(await readFile(join(outDir, file)))
        .digest("hex");
      expect(actual).toBe(hash);
    }
  });

  it("共有モジュール（SDK・Vue・zod）はバンドルに含めず、ホストの窓口から受け取る", async () => {
    for (const file of Object.keys(manifest.files).filter((f) => f.endsWith(".js"))) {
      const code = await readFile(join(outDir, file), "utf8");
      expect(code).not.toMatch(/from\s*["'](vue|zod|@engine\/[^"']+)["']/);
      // Vue のランタイムの実装が紛れ込んでいない
      expect(code).not.toContain("createRenderer");
    }
    const board = Object.keys(manifest.files).find((f) => /^chunks\/Board-.*\.js$/.test(f))!;
    expect(await readFile(join(outDir, board), "utf8")).toContain(
      'globalThis.__UGE_SHARED__.import("vue")',
    );
  });

  it("サーバー向けのエントリは Vue を提供しないホストで読み込め、元のルールと同じ結果になる", async () => {
    const { extensions } = await loadBuilt(outDir, "server");
    expect(extensions.map((e) => e.type)).toEqual(["nim_template"]);
    const fromBundle = playout(extensions[0]!);
    const fromSource = playout(template as unknown as AnyGameExtension);
    expect(fromBundle.length).toBeGreaterThan(3);
    expect(fromBundle).toEqual(fromSource);
  });

  it("サーバー向けのビルドには盤面の実装を含めない", async () => {
    const serverFiles = Object.keys(manifest.files).filter((f) => f.startsWith("server/"));
    for (const file of serverFiles) {
      const code = await readFile(join(outDir, file), "utf8");
      expect(code).not.toContain("nim-board");
    }
  });

  it("画像の遅延ロード（ui.icon）はバンドルの中で data URI になる（ホストの静的ファイルに頼らない）", async () => {
    const { extensions } = await loadBuilt(outDir, "browser");
    const icon = (extensions[0] as AnyGameExtension).ui?.icon;
    if (typeof icon !== "function") throw new Error("ui.icon should be a lazy loader");
    expect((await icon()).default).toStartWith("data:image/svg+xml");
    // エントリには埋め込まない（ゲーム一覧を読むだけで全ゲームの画像を読まないように）
    expect(await readFile(join(outDir, "index.js"), "utf8")).not.toContain("data:image/svg+xml");
  });
});

describe("buildExtension（React の雛形）", () => {
  let outDir: string;
  let manifest: ExtensionManifest;

  beforeAll(async () => {
    ({ outDir, manifest } = await buildExtension({
      root: REACT_TEMPLATE_DIR,
      outDir: join(work, "react"),
    }));
  }, 60_000);

  it("React はバンドルに含めず、盤面のチャンクはホストの窓口から React と JSX のランタイムを受け取る", async () => {
    expect(manifest.styles).toEqual(["index.css"]);
    for (const file of Object.keys(manifest.files).filter((f) => f.endsWith(".js"))) {
      const code = await readFile(join(outDir, file), "utf8");
      expect(code).not.toMatch(/from\s*["'](react|react-dom|react\/jsx-runtime)["']/);
      // React の実装が紛れ込んでいない
      expect(code).not.toContain("__SECRET_INTERNALS");
      expect(code).not.toContain("react.transitional.element");
    }
    const board = Object.keys(manifest.files).find((f) => /^chunks\/Board-.*\.js$/.test(f))!;
    const code = await readFile(join(outDir, board), "utf8");
    expect(code).toContain('globalThis.__UGE_SHARED__.import("react/jsx-runtime")');
    expect(code).toContain('globalThis.__UGE_SHARED__.import("@engine/sdk/react")');
  });

  it("サーバー向けのビルドでは盤面（.tsx）を空にし、React を持たないホストで読み込める", async () => {
    for (const file of Object.keys(manifest.files).filter((f) => f.startsWith("server/"))) {
      const code = await readFile(join(outDir, file), "utf8");
      expect(code).not.toContain("breakthrough-board");
      expect(code).not.toMatch(
        /__UGE_SHARED__\.import\("(react|react-dom|react\/jsx-runtime|@engine\/sdk\/react)"\)/,
      );
    }
    const { extensions } = await loadBuilt(outDir, "server");
    expect(extensions.map((e) => e.type)).toEqual(["breakthrough_react_template"]);
    expect(playout(extensions[0] as AnyGameExtension).length).toBeGreaterThan(3);
  });
});

describe("buildExtension（Node の組み込みを使う拡張機能）", () => {
  it("ビルドが失敗する（ホストのサンドボックスでは Node の組み込みを使えず、ブラウザ向けの空のモジュールにもしない）", async () => {
    await expect(
      buildExtension({ root: FIXTURE_DIR, outDir: join(work, "builtin") }),
    ).rejects.toThrow('"assert" is a Node built-in module');
  }, 60_000);

  it("package.json の無いディレクトリはエラー", async () => {
    await expect(buildExtension({ root: work, outDir: join(work, "none") })).rejects.toThrow();
  });
});

describe("buildExtension（同梱のファイルを使う拡張機能）", () => {
  it("`?url&no-inline` の import は assets/ にファイルのまま出し、チャンクからの相対 URL で引ける", async () => {
    const { outDir, manifest } = await buildExtension({
      root: ASSETS_FIXTURE_DIR,
      outDir: join(work, "assets"),
    });
    const assets = Object.keys(manifest.files).filter((f) => f.startsWith("assets/"));
    expect(assets).toEqual([expect.stringMatching(/^assets\/model-[\w-]+\.glb$/)]);
    // base64 で JS に埋め込まない
    for (const file of Object.keys(manifest.files).filter((f) => f.endsWith(".js"))) {
      expect(await readFile(join(outDir, file), "utf8")).not.toContain("data:");
    }

    const { extensions } = await loadBuilt(outDir, "browser");
    const ui = (extensions[0] as unknown as { ui: { model: () => Promise<{ default: string }> } })
      .ui;
    const url = (await ui.model()).default;
    expect(url).toBe(pathToFileURL(join(outDir, assets[0]!)).href);
    expect(await readFile(fileURLToPath(url), "utf8")).toBe("glTF-fixture-binary");
  }, 60_000);
});
