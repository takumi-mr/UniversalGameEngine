// EXTENSIONS_DIR のバンドルの読み込み: 正しいバンドルだけを登録し、壊れたものは飛ばしてサーバーを止めない。
// バンドルは手書き（ビルダーの出力と同じ形: manifest.json + サーバー向けのエントリ）。
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUNDLE_FORMAT, SDK_VERSION } from "@engine/sdk/extension/bundle";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { loadBundlesFromDir } from "@engine/backend/extensions/installedBundles";

let dir: string;

const manifestFor = (type: string, patch: Record<string, unknown> = {}) => ({
  format: BUNDLE_FORMAT,
  id: `@test/${type}`,
  version: "1.0.0",
  sdk: SDK_VERSION,
  entry: "index.js",
  serverEntry: "server/index.js",
  games: [{ type, version: "1.0.0", name: type }],
  ...patch,
});

/** 共有モジュール（SDK）を窓口から受け取るサーバー向けのエントリ */
const serverEntryFor = (type: string) => `
const { SDK_VERSION } = await globalThis.__UGE_SHARED__.import("@engine/sdk/extension/bundle");
export default [{ type: ${JSON.stringify(type)}, version: "1.0.0", name: ${JSON.stringify(type)}, ruleset: { sdk: SDK_VERSION } }];
`;

async function writeBundle(name: string, manifest: unknown, serverEntry?: string) {
  const root = join(dir, name);
  await mkdir(join(root, "server"), { recursive: true });
  await writeFile(
    join(root, "manifest.json"),
    typeof manifest === "string" ? manifest : JSON.stringify(manifest),
  );
  if (serverEntry !== undefined) await writeFile(join(root, "server", "index.js"), serverEntry);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "uge-installed-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("loadBundlesFromDir", () => {
  it("正しいバンドルを登録し、壊れたもの・バンドルでないディレクトリは飛ばす", async () => {
    await writeBundle("a-good", manifestFor("good_game"), serverEntryFor("good_game"));
    await writeBundle("b-bad-json", "{ not json");
    await writeBundle("c-missing-entry", manifestFor("missing_entry"));
    await writeBundle(
      "d-newer-sdk",
      manifestFor("newer_sdk", { sdk: "99.0.0" }),
      serverEntryFor("newer_sdk"),
    );
    await writeBundle("e-mismatch", manifestFor("declared"), serverEntryFor("actual"));
    await mkdir(join(dir, "f-not-a-bundle"));

    const registered: AnyGameExtension[] = [];
    const error = spyOn(console, "error").mockImplementation(() => {});
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      const loaded = await loadBundlesFromDir(dir, (exts) => registered.push(...exts));
      expect(loaded.map((b) => b.dirName)).toEqual(["a-good"]);
      expect(loaded[0]!.manifest.id).toBe("@test/good_game");
      expect(registered.map((e) => e.type)).toEqual(["good_game"]);
      // ホストの SDK を窓口から受け取っている
      expect((registered[0]!.ruleset as unknown as { sdk: string }).sdk).toBe(SDK_VERSION);
      // bad-json / missing-entry / newer-sdk / mismatch の 4 つ
      expect(error).toHaveBeenCalledTimes(4);
    } finally {
      error.mockRestore();
      log.mockRestore();
    }
  });

  it("登録で失敗した（type が登録済み）バンドルは読み込めた一覧に入れない", async () => {
    await writeBundle("clash", manifestFor("clash_game"), serverEntryFor("clash_game"));
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      const loaded = await loadBundlesFromDir(dir, () => {
        throw new Error('Game type "clash_game" is already registered');
      });
      expect(loaded).toEqual([]);
      expect(error).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
    }
  });

  it("ディレクトリが無ければ何も読み込まない", async () => {
    expect(await loadBundlesFromDir(join(dir, "nothing"), () => {})).toEqual([]);
  });
});
