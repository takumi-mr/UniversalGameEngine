// ビルダー: 拡張機能をバンドルにし、ホストと同じ手順（loadExtensionBundle）で読み込めること。
// 題材は SDK の雛形（石取り。Vue の盤面・効果音・スタイルあり）と、Node の組み込みを使う（ので断る）テスト用の拡張機能。
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ASSET_BASE_GLOBAL,
  BUNDLE_FORMAT,
  SDK_VERSION,
  type ExtensionManifest,
} from "@engine/sdk/extension/bundle";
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

/** ESM の静的・動的 import のうち、バンドルの外を指すもの（相対パスでないもの） */
function bareImports(code: string): string[] {
  const found = [
    ...code.matchAll(/^(?:import|export)\b[^\n;]*?\bfrom\s*["']([^"']+)["']/gm),
    ...code.matchAll(/(?<![.\w$])import\(\s*["']([^"']+)["']\s*\)/g),
    ...code.matchAll(/^import\s*["']([^"']+)["']/gm),
  ].map((m) => m[1]!);
  return found.filter((spec) => !spec.startsWith("./") && !spec.startsWith("../"));
}

/** サーバー向けのエントリが import した画像・音源の URL の前に付ける値を置いて、fn を動かす（ホストのページと同じ） */
async function withAssetBase<T>(base: string, fn: () => Promise<T>): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  g[ASSET_BASE_GLOBAL] = base;
  try {
    return await fn();
  } finally {
    delete g[ASSET_BASE_GLOBAL];
  }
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
      format: BUNDLE_FORMAT,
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

  it("ブラウザ向けは SDK・Vue・zod を含めて何も import しない。サーバー向けだけが SDK・zod をホストの窓口から受け取る", async () => {
    const js = Object.keys(manifest.files).filter((f) => f.endsWith(".js"));
    const browser = js.filter((f) => !f.startsWith("server/"));
    const server = js.filter((f) => f.startsWith("server/"));
    let browserCode = "";
    for (const file of browser) {
      const code = await readFile(join(outDir, file), "utf8");
      expect(bareImports(code)).toEqual([]);
      expect(code).not.toContain("__UGE_SHARED__");
      browserCode += code;
    }
    // Vue のランタイムが入っている
    expect(browserCode).toContain("createRenderer");
    let serverCode = "";
    for (const file of server) {
      const code = await readFile(join(outDir, file), "utf8");
      expect(bareImports(code)).toEqual([]);
      expect(code).not.toContain("createRenderer");
      serverCode += code;
    }
    expect(serverCode).toContain('globalThis.__UGE_SHARED__.import("zod")');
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

  it("画像の遅延ロード（ui.icon）はバンドルの中で data URI になる（ブラウザ向けもサーバー向けも）", async () => {
    const { extensions } = await loadBuilt(outDir, "browser");
    const icon = (extensions[0] as AnyGameExtension).ui?.icon;
    if (typeof icon !== "function") throw new Error("ui.icon should be a lazy loader");
    expect((await icon()).default).toStartWith("data:image/svg+xml");
    // エントリには埋め込まない（ゲーム一覧を読むだけで全ゲームの画像を読まないように）
    expect(await readFile(join(outDir, "index.js"), "utf8")).not.toContain("data:image/svg+xml");
    // ホストのページはサーバー向けのエントリ（サンドボックス）からアイコンを取る
    const { extensions: server } = await loadBuilt(outDir, "server");
    const serverIcon = (server[0] as AnyGameExtension).ui?.icon;
    if (typeof serverIcon !== "function") throw new Error("ui.icon should be a lazy loader");
    expect((await serverIcon()).default).toStartWith("data:image/svg+xml");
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

  it("React と JSX のランタイムを盤面のチャンクに含め、何も import しない", async () => {
    expect(manifest.styles).toEqual(["index.css"]);
    let code = "";
    for (const file of Object.keys(manifest.files).filter((f) => f.endsWith(".js"))) {
      if (file.startsWith("server/")) continue;
      const text = await readFile(join(outDir, file), "utf8");
      expect(bareImports(text)).toEqual([]);
      code += text;
    }
    // React の実装が入っている（本番用のランタイム）
    expect(code).toContain("react.transitional.element");
    expect(code).not.toContain("jsxDEV");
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

    // サーバー向けのエントリでは、同じファイルをバンドルの URL（ホストのページが置く）から指す
    const base = "https://api.example/extensions/files/assets/";
    const fromServer = await withAssetBase(base, async () => {
      const { extensions: server } = await loadBuilt(outDir, "server");
      const serverUi = (
        server[0] as unknown as { ui: { model: () => Promise<{ default: string }> } }
      ).ui;
      return (await serverUi.model()).default;
    });
    expect(fromServer).toBe(`${base}${assets[0]}`);
  }, 60_000);
});
