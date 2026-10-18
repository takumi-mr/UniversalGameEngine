// EXTENSIONS_DIR のバンドルの読み込み: 正しいバンドルだけを登録し、壊れたものは飛ばしてサーバーを止めない。
// バンドルは手書き（ビルダーの出力と同じ形: manifest.json + サーバー向けのエントリ。manifest.files にハッシュ）。
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUNDLE_FORMAT, SDK_VERSION } from "@engine/sdk/extension/bundle";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { loadBundlesFromDir } from "@engine/extension-host/bundleDir";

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

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** バンドルを書く。manifest がオブジェクトなら、サーバー向けのエントリのハッシュを files に入れる（tamper で中身だけ差し替える） */
async function writeBundle(name: string, manifest: unknown, serverEntry?: string, tamper?: string) {
  const root = join(dir, name);
  await mkdir(join(root, "server"), { recursive: true });
  const withFiles =
    typeof manifest === "object" && manifest !== null && serverEntry !== undefined
      ? { ...manifest, files: { "server/index.js": sha256(serverEntry) } }
      : manifest;
  await writeFile(
    join(root, "manifest.json"),
    typeof withFiles === "string" ? withFiles : JSON.stringify(withFiles),
  );
  if (serverEntry !== undefined) {
    await writeFile(join(root, "server", "index.js"), tamper ?? serverEntry);
  }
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
    // 置いた後に書き換えられた（manifest のハッシュと合わない）
    await writeBundle(
      "g-tampered",
      manifestFor("tampered"),
      serverEntryFor("tampered"),
      `${serverEntryFor("tampered")}
// changed`,
    );
    // サンドボックスで使えないもの（Node の組み込み）を import する
    await writeBundle(
      "h-node-import",
      manifestFor("node_import"),
      `import { readFileSync } from "node:fs";
export default [{ type: "node_import", version: "1.0.0", name: "x", ruleset: { readFileSync } }];`,
    );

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
      // bad-json / missing-entry / newer-sdk / mismatch / tampered / node-import の 6 つ
      expect(error).toHaveBeenCalledTimes(6);
      const messages = error.mock.calls.map((args) => args.map(String).join(" "));
      expect(messages.some((m) => m.includes("does not match its SHA-256"))).toBe(true);
      expect(messages.some((m) => m.includes('"node:fs" cannot be imported'))).toBe(true);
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

  it("trusted ならサンドボックスに入れずにネイティブで読む（学習サーバーの RL_TRUST_EXTENSIONS）。ハッシュは同じく確かめる", async () => {
    const probe = (type: string) =>
      `export default [{ type: ${JSON.stringify(type)}, version: "1.0.0", name: "x", ruleset: { where: typeof process } }];`;
    await writeBundle("probe", manifestFor("probe_game"), probe("probe_game"));
    await writeBundle(
      "tampered",
      manifestFor("tampered_probe"),
      probe("tampered_probe"),
      `${probe("tampered_probe")}
// changed`,
    );
    const where = async (trusted: boolean) => {
      const registered: AnyGameExtension[] = [];
      const error = spyOn(console, "error").mockImplementation(() => {});
      const log = spyOn(console, "log").mockImplementation(() => {});
      try {
        await loadBundlesFromDir(dir, (exts) => registered.push(...exts), { trusted });
        expect(error).toHaveBeenCalledTimes(1); // tampered
      } finally {
        error.mockRestore();
        log.mockRestore();
      }
      expect(registered.map((e) => e.type)).toEqual(["probe_game"]);
      return (registered[0]!.ruleset as unknown as { where: string }).where;
    };
    expect(await where(false)).toBe("undefined");
    expect(await where(true)).toBe("object");
  });

  it("ディレクトリが無ければ何も読み込まない", async () => {
    expect(await loadBundlesFromDir(join(dir, "nothing"), () => {})).toEqual([]);
  });
});
