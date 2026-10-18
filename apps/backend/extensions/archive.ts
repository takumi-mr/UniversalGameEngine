// apps/backend/extensions/archive.ts
//
// アップロードされた拡張機能（.ugex = `uge-ext build` の出力ディレクトリを zip にしたもの）を展開して検査する。
// 中身を 1 バイトも書き出す前に、manifest の形式・ファイルの一覧とハッシュの一致・大きさの上限を確かめる。
// 署名（signature.json。manifest.files には載らない）はここでは読むだけで、信頼するかは installedBundles が判定する。
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import {
  isSafeBundlePath,
  parseExtensionManifest,
  type ExtensionManifest,
} from "@engine/sdk/extension/bundle";
import { SIGNATURE_FILE } from "@engine/sdk/extension/signature";

/** インストールの失敗。status は HTTP のステータス、code はフロントの文言のキー */
export class ExtensionInstallError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  constructor(code: string, status: number, message: string, details?: unknown) {
    super(message);
    this.name = "ExtensionInstallError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface UnpackedBundle {
  manifest: ExtensionManifest;
  /** バンドルのルートからの相対パス → 中身（manifest.json・signature.json を含む） */
  files: Map<string, Uint8Array>;
  /** manifest.json のバイト列（署名の対象） */
  manifestBytes: Uint8Array;
  /** signature.json のバイト列（無ければ undefined） */
  signatureBytes?: Uint8Array;
  /** アーカイブ全体の SHA-256（同じものの再アップロードの判定に使う） */
  sha256: string;
}

/** 展開後の合計の上限（zip 爆弾を弾く）とファイル数の上限 */
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;
const MAX_FILES = 1000;

export const sha256Hex = (data: Uint8Array): string =>
  createHash("sha256").update(data).digest("hex");

/** .ugex を展開して検査する。問題があれば ExtensionInstallError */
export function unpackExtensionArchive(archive: Uint8Array, maxBytes: number): UnpackedBundle {
  if (archive.byteLength > maxBytes) {
    throw new ExtensionInstallError(
      "TOO_LARGE",
      413,
      `The archive is ${archive.byteLength} bytes (limit ${maxBytes})`,
    );
  }

  let entries: Record<string, Uint8Array>;
  let unpackedBytes = 0;
  let fileCount = 0;
  try {
    entries = unzipSync(archive, {
      filter: (file) => {
        // 展開する前に宣言された大きさで弾く（実際の大きさは下でもう一度数える）
        unpackedBytes += file.originalSize;
        fileCount++;
        if (unpackedBytes > MAX_UNPACKED_BYTES || fileCount > MAX_FILES) {
          throw new ExtensionInstallError(
            "TOO_LARGE",
            413,
            `The archive expands beyond ${MAX_UNPACKED_BYTES} bytes or ${MAX_FILES} files`,
          );
        }
        return !file.name.endsWith("/");
      },
    });
  } catch (err) {
    if (err instanceof ExtensionInstallError) throw err;
    throw new ExtensionInstallError("INVALID_ARCHIVE", 400, "The file is not a valid .ugex (zip)");
  }

  const files = new Map<string, Uint8Array>();
  let total = 0;
  for (const [name, data] of Object.entries(entries)) {
    if (!isSafeBundlePath(name)) {
      throw new ExtensionInstallError(
        "INVALID_ARCHIVE",
        400,
        `Unsafe path in the archive: ${name}`,
      );
    }
    total += data.byteLength;
    files.set(name, data);
  }
  if (total > MAX_UNPACKED_BYTES) {
    throw new ExtensionInstallError("TOO_LARGE", 413, "The archive expands beyond the limit");
  }

  const manifestBytes = files.get("manifest.json");
  if (!manifestBytes) {
    throw new ExtensionInstallError("INVALID_ARCHIVE", 400, "manifest.json is missing");
  }
  let manifest: ExtensionManifest;
  try {
    manifest = parseExtensionManifest(JSON.parse(new TextDecoder().decode(manifestBytes)));
  } catch (err) {
    throw new ExtensionInstallError(
      "INVALID_MANIFEST",
      400,
      err instanceof Error ? err.message : "Invalid manifest.json",
    );
  }

  // manifest の files とアーカイブの中身がちょうど一致し、ハッシュも合うこと
  const listed = new Set(Object.keys(manifest.files));
  for (const name of files.keys()) {
    if (name !== "manifest.json" && name !== SIGNATURE_FILE && !listed.has(name)) {
      throw new ExtensionInstallError("INTEGRITY", 400, `${name} is not listed in manifest.files`);
    }
  }
  for (const [name, hash] of Object.entries(manifest.files)) {
    const data = files.get(name);
    if (!data) throw new ExtensionInstallError("INTEGRITY", 400, `${name} is missing`);
    if (sha256Hex(data) !== hash) {
      throw new ExtensionInstallError("INTEGRITY", 400, `${name} does not match its SHA-256`);
    }
  }
  for (const path of [manifest.entry, manifest.serverEntry, ...manifest.styles]) {
    if (!listed.has(path)) {
      throw new ExtensionInstallError("INTEGRITY", 400, `${path} is not in the bundle`);
    }
  }

  return {
    manifest,
    files,
    manifestBytes,
    signatureBytes: files.get(SIGNATURE_FILE),
    sha256: sha256Hex(archive),
  };
}
