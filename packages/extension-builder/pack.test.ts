// pack / sign: .ugex に署名を入れ、ディレクトリにも signature.json を書く。署名はホストと同じ検証（verifyBundleSignature）で通る
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { BUNDLE_FORMAT, SDK_VERSION } from "@engine/sdk/extension/bundle";
import {
  generateSigningKey,
  parseTrustedKeys,
  SIGNATURE_FILE,
  verifyBundleSignature,
} from "@engine/sdk/extension/signature";
import { packBundle, signArchive, signBundleDir } from "@engine/extension-builder/pack";

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "uge-pack-"));
  await mkdir(join(dir, "server"), { recursive: true });
  await writeFile(join(dir, "server", "index.js"), "export default [];");
  await writeFile(join(dir, "stray.txt"), "not in the manifest");
  await writeFile(
    join(dir, "manifest.json"),
    JSON.stringify({
      format: BUNDLE_FORMAT,
      id: "@test/pack",
      version: "1.0.0",
      sdk: SDK_VERSION,
      entry: "server/index.js",
      serverEntry: "server/index.js",
      styles: [],
      games: [{ type: "pack_game", version: "1.0.0", name: "Pack" }],
      files: { "server/index.js": "0".repeat(64) },
    }),
  );
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("signing bundles", () => {
  it("pack に鍵を渡すと、ディレクトリと .ugex の両方に署名が入り、ホストの検証で通る", async () => {
    const key = await generateSigningKey();
    const trusted = await parseTrustedKeys(`ci:${key.publicKey}`);
    const { archive } = await packBundle(dir, { signingKey: key.privateKey });
    const entries = unzipSync(archive);
    expect(Object.keys(entries).sort()).toEqual([
      "manifest.json",
      "server/index.js",
      SIGNATURE_FILE,
    ]);
    const signature: unknown = JSON.parse(new TextDecoder().decode(entries[SIGNATURE_FILE]));
    expect(await verifyBundleSignature(entries["manifest.json"]!, signature, trusted)).toEqual({
      status: "trusted",
      keyId: key.keyId,
      keyName: "ci",
    });
    // ディレクトリにも書いてあるので、そのまま EXTENSIONS_DIR に置ける
    const onDisk: unknown = JSON.parse(await readFile(join(dir, SIGNATURE_FILE), "utf8"));
    expect(onDisk).toEqual(signature);
  });

  it("作った .ugex に署名を入れ直せる（中身は変えない）", async () => {
    const first = await generateSigningKey();
    const second = await generateSigningKey();
    await signBundleDir(dir, first.privateKey);
    const { archive } = await packBundle(dir);
    const resigned = await signArchive(archive, second.privateKey);
    const entries = unzipSync(resigned.archive);
    const before = unzipSync(archive);
    expect(entries["server/index.js"]).toEqual(before["server/index.js"]!);
    expect(entries["manifest.json"]).toEqual(before["manifest.json"]!);
    const signature: unknown = JSON.parse(new TextDecoder().decode(entries[SIGNATURE_FILE]));
    const check = await verifyBundleSignature(
      entries["manifest.json"]!,
      signature,
      await parseTrustedKeys(second.publicKey),
    );
    expect(check.status).toBe("trusted");
  });
});
