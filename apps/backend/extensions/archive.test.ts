import { describe, expect, it } from "bun:test";
import { zipSync } from "fflate";
import { ExtensionInstallError, unpackExtensionArchive } from "@engine/backend/extensions/archive";
import {
  bundleFiles,
  bundleFixture,
  zipBundle,
} from "@engine/backend/extensions/__fixtures__/bundleFixture";

const LIMIT = 1024 * 1024;

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (err) {
    return err instanceof ExtensionInstallError ? err.code : `unexpected: ${String(err)}`;
  }
  return undefined;
};

describe("unpackExtensionArchive", () => {
  it("正しいアーカイブを展開し、manifest とファイルを返す", () => {
    const { manifest, archive } = bundleFixture("archive_ok");
    const unpacked = unpackExtensionArchive(archive, LIMIT);
    expect(unpacked.manifest).toEqual(manifest);
    // 署名（signature.json）は manifest.files に載らないが、アーカイブに入っていてよい
    expect([...unpacked.files.keys()].sort()).toEqual(
      ["index.css", "index.js", "manifest.json", "server/index.js", "signature.json"].sort(),
    );
    expect(unpacked.signatureBytes).toBeDefined();
    expect(new TextDecoder().decode(unpacked.manifestBytes)).toBe(JSON.stringify(manifest));
    expect(unpacked.sha256).toMatch(/^[0-9a-f]{64}$/);
    const unsigned = unpackExtensionArchive(
      bundleFixture("archive_ok", { signWith: false }).archive,
      LIMIT,
    );
    expect(unsigned.signatureBytes).toBeUndefined();
  });

  it("zip でないもの・manifest の無いもの・壊れた manifest は拒否する", () => {
    expect(codeOf(() => unpackExtensionArchive(new TextEncoder().encode("hello"), LIMIT))).toBe(
      "INVALID_ARCHIVE",
    );
    expect(
      codeOf(() => unpackExtensionArchive(zipSync({ "a.js": new Uint8Array(1) }), LIMIT)),
    ).toBe("INVALID_ARCHIVE");
    const { files } = bundleFiles("archive_bad_manifest");
    expect(codeOf(() => unpackExtensionArchive(zipBundle({ format: 99 }, files), LIMIT))).toBe(
      "INVALID_MANIFEST",
    );
  });

  it("manifest に無いファイル・欠けたファイル・ハッシュの合わないファイルは拒否する", () => {
    const { manifest, files } = bundleFiles("archive_integrity");
    const extra = zipBundle(manifest, files, { "evil.js": new Uint8Array([1]) });
    expect(codeOf(() => unpackExtensionArchive(extra, LIMIT))).toBe("INTEGRITY");

    const { "index.css": _css, ...missing } = files;
    expect(codeOf(() => unpackExtensionArchive(zipBundle(manifest, missing), LIMIT))).toBe(
      "INTEGRITY",
    );

    const tampered = zipBundle(manifest, files, {
      "server/index.js": new TextEncoder().encode("export default [];"),
    });
    expect(codeOf(() => unpackExtensionArchive(tampered, LIMIT))).toBe("INTEGRITY");
  });

  it("バンドルの外を指すパスは拒否する", () => {
    const { manifest, files } = bundleFiles("archive_path");
    const archive = zipBundle(manifest, files, { "../escape.js": new Uint8Array([1]) });
    expect(codeOf(() => unpackExtensionArchive(archive, LIMIT))).toBe("INVALID_ARCHIVE");
  });

  it("上限を超えるアーカイブは拒否する", () => {
    const { archive } = bundleFixture("archive_large");
    expect(codeOf(() => unpackExtensionArchive(archive, 10))).toBe("TOO_LARGE");
  });
});
