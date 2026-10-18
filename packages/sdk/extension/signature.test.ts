// バンドルの署名: 署名した manifest は信頼する鍵で通り、書き換え・知らない鍵・署名なしは理由つきで区別できる
import { describe, expect, it } from "bun:test";
import {
  generateSigningKey,
  importSigningKey,
  parseTrustedKeys,
  signManifest,
  verifyBundleSignature,
} from "@engine/sdk/extension/signature";

const manifest = new TextEncoder().encode('{"id":"@test/x","version":"1.0.0"}\n');

describe("bundle signatures", () => {
  it("署名した manifest は信頼する鍵で通る", async () => {
    const key = await generateSigningKey();
    const trusted = await parseTrustedKeys(`ci:${key.publicKey}`);
    expect(trusted[0]!.keyId).toBe(key.keyId);
    const signature = await signManifest(manifest, key.privateKey);
    expect(await verifyBundleSignature(manifest, signature, trusted)).toEqual({
      status: "trusted",
      keyId: key.keyId,
      keyName: "ci",
    });
  });

  it("秘密鍵から公開鍵と keyId が分かる", async () => {
    const key = await generateSigningKey();
    const imported = await importSigningKey(key.privateKey);
    expect(imported.keyId).toBe(key.keyId);
  });

  it("書き換え・知らない鍵・署名なし・壊れた署名を区別する", async () => {
    const key = await generateSigningKey();
    const other = await generateSigningKey();
    const trusted = await parseTrustedKeys(key.publicKey);
    const signature = await signManifest(manifest, key.privateKey);

    const tampered = new TextEncoder().encode('{"id":"@test/x","version":"1.0.1"}\n');
    expect((await verifyBundleSignature(tampered, signature, trusted)).status).toBe("invalid");
    const byOther = await signManifest(manifest, other.privateKey);
    expect(await verifyBundleSignature(manifest, byOther, trusted)).toEqual({
      status: "untrusted-key",
      keyId: other.keyId,
    });
    expect(await verifyBundleSignature(manifest, undefined, trusted)).toEqual({
      status: "unsigned",
    });
    expect((await verifyBundleSignature(manifest, { format: 1 }, trusted)).status).toBe("invalid");
    // 鍵の一覧から外すと、その鍵の署名は「知らない鍵」になる
    expect((await verifyBundleSignature(manifest, signature, [])).status).toBe("untrusted-key");
  });

  it("信頼する鍵の一覧の書き方（名前・区切り）と誤り", async () => {
    const a = await generateSigningKey();
    const b = await generateSigningKey();
    const keys = await parseTrustedKeys(` main:${a.publicKey},\n${b.publicKey} `);
    expect(keys.map((k) => k.name)).toEqual(["main", b.keyId]);
    expect(await parseTrustedKeys(undefined)).toEqual([]);
    await expect(parseTrustedKeys("x:AAAA")).rejects.toThrow("32-byte");
  });
});
