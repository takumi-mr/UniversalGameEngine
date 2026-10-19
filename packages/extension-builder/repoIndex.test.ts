// repo-index: .ugex からストアのカタログを作る。ゲームの説明・人数・文言はサーバー向けのエントリから取り、
// ホストと同じ検査（parseRepositoryIndex）を通る形で書く
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SDK_VERSION, BUNDLE_FORMAT } from "@engine/sdk/extension/bundle";
import { generateSigningKey } from "@engine/sdk/extension/signature";
import { parseRepositoryIndex } from "@engine/sdk/extension/repository";
import { packBundle } from "@engine/extension-builder/pack";
import { createRepositoryIndex, writeRepositoryIndex } from "@engine/extension-builder/repoIndex";

let dir: string;
let signingKey: string;

/** サーバー向けのエントリだけのバンドルを作って .ugex にする */
async function makeArchive(version: string, options: { sdk?: string; sign?: boolean } = {}) {
  const bundle = join(dir, `bundle-${version}`);
  await mkdir(join(bundle, "server"), { recursive: true });
  const entry = `export default [{
    type: "repo_game", version: "1.0.0", name: "Repo Game", description: "A test game ${version}",
    emoji: "🎲", minPlayers: 2, maxPlayers: 4, ruleset: {},
    ui: { category: "Board Games", messages: { ja: { name: "テスト", description: "説明 ${version}" }, en: { name: "Repo Game", description: "A test game" } } },
  }];`;
  await writeFile(join(bundle, "server", "index.js"), entry);
  await writeFile(
    join(bundle, "manifest.json"),
    JSON.stringify({
      format: BUNDLE_FORMAT,
      id: "@test/repo",
      version,
      sdk: options.sdk ?? SDK_VERSION,
      entry: "server/index.js",
      serverEntry: "server/index.js",
      styles: [],
      games: [{ type: "repo_game", version: "1.0.0", name: "Repo Game" }],
      files: { "server/index.js": createHash("sha256").update(entry).digest("hex") },
    }),
  );
  const { archive } = await packBundle(bundle, options.sign ? { signingKey } : {});
  const path = join(dir, "out", `test-repo-${version}.ugex`);
  await mkdir(join(dir, "out"), { recursive: true });
  await writeFile(path, archive);
  return { path, archive };
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "uge-repo-index-test-"));
  signingKey = (await generateSigningKey()).privateKey;
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("uge-ext repo-index", () => {
  it(".ugex からカタログを作り、ゲームの情報・ハッシュ・署名の鍵を載せる", async () => {
    const { archive } = await makeArchive("1.0.0", { sign: true });
    const outFile = join(dir, "out", "uge-repository.json");
    const now = new Date("2026-10-19T00:00:00.000Z");
    const result = await writeRepositoryIndex({
      inputs: [join(dir, "out")],
      outFile,
      name: "Test",
      now,
    });
    expect(result.added).toEqual(["@test/repo@1.0.0"]);
    const written = parseRepositoryIndex(JSON.parse(await readFile(outFile, "utf8")));
    expect(written).toEqual(result.index);
    const ext = written.extensions[0]!;
    expect(ext).toMatchObject({
      id: "@test/repo",
      name: "Repo Game",
      description: "A test game 1.0.0",
    });
    const v = ext.versions[0]!;
    expect(v).toMatchObject({
      version: "1.0.0",
      sdk: SDK_VERSION,
      url: "test-repo-1.0.0.ugex",
      sha256: createHash("sha256").update(archive).digest("hex"),
      size: archive.byteLength,
      publishedAt: now.toISOString(),
    });
    expect(v.signedBy).toMatch(/^[0-9a-f]{16}$/);
    expect(v.games).toEqual([
      {
        type: "repo_game",
        version: "1.0.0",
        name: "Repo Game",
        description: "A test game 1.0.0",
        emoji: "🎲",
        minPlayers: 2,
        maxPlayers: 4,
        category: "Board Games",
        messages: {
          ja: { name: "テスト", description: "説明 1.0.0" },
          en: { name: "Repo Game", description: "A test game" },
        },
      },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("--merge は既存の版を残し、新しい版を先頭に並べる。--base-url で絶対 URL にする", async () => {
    const outFile = join(dir, "out", "uge-repository.json");
    await makeArchive("1.1.0", { sign: true });
    const result = await createRepositoryIndex({
      inputs: [join(dir, "out", "test-repo-1.1.0.ugex")],
      outFile,
      merge: true,
      baseUrl: "https://example.com/releases/v1.1.0/",
    });
    expect(result.index.name).toBe("Test");
    const versions = result.index.extensions[0]!.versions;
    expect(versions.map((v) => v.version)).toEqual(["1.1.0", "1.0.0"]);
    expect(versions[0]!.url).toBe("https://example.com/releases/v1.1.0/test-repo-1.1.0.ugex");
    expect(versions[1]!.url).toBe("test-repo-1.0.0.ugex");
    expect(result.index.extensions[0]!.description).toBe("A test game 1.1.0");
  });

  it("署名の無いもの・読み込めないものは警告して manifest の名前だけを載せる", async () => {
    const { path } = await makeArchive("2.0.0", { sdk: "99.0.0" });
    const result = await createRepositoryIndex({ inputs: [path], outFile: join(dir, "x.json") });
    expect(result.warnings.some((w) => w.includes("not signed"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("could not load"))).toBe(true);
    expect(result.index.extensions[0]!.versions[0]!.games).toEqual([
      { type: "repo_game", version: "1.0.0", name: "Repo Game" },
    ]);
  });

  it(".ugex が無ければ失敗する", async () => {
    const empty = join(dir, "empty");
    await mkdir(empty, { recursive: true });
    await expect(
      createRepositoryIndex({ inputs: [empty], outFile: join(dir, "y.json") }),
    ).rejects.toThrow(/No \.ugex/);
  });
});
