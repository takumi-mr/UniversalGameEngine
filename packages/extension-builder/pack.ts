// packages/extension-builder/pack.ts
//
// ビルド済みのバンドル（buildExtension の出力ディレクトリ）を、管理画面からアップロードできる 1 ファイル（.ugex = zip）にする。
// 入れるのは manifest.json と manifest.files に載っているファイルと、署名（signature.json）だけ（出力先に紛れ込んだ他のファイルは入れない）。
//
// 署名（@engine/sdk/extension/signature）: ホストは信頼する鍵（EXTENSION_TRUSTED_KEYS）で署名されたバンドルだけを読み込む。
// signBundleDir はバンドルのディレクトリに signature.json を書き（EXTENSIONS_DIR に置くとき）、signArchive は .ugex に入れる。
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { unzipSync, zipSync, type Zippable } from "fflate";
import { parseExtensionManifest, type ExtensionManifest } from "@engine/sdk/extension/bundle";
import { SIGNATURE_FILE, signManifest } from "@engine/sdk/extension/signature";

/** .ugex のファイル名（@scope/name@1.2.3 → scope-name-1.2.3.ugex） */
export function archiveFileName(manifest: Pick<ExtensionManifest, "id" | "version">): string {
  const base = manifest.id.replace(/^@/, "").replace(/[^A-Za-z0-9._-]+/g, "-");
  return `${base}-${manifest.version}.ugex`;
}

/** 更新日時を固定して、同じバンドルからは同じバイト列ができるようにする */
const zip = (files: Zippable) =>
  zipSync(files, { level: 9, mtime: new Date("2000-01-01T00:00:00Z") });

const encodeSignature = async (manifestBytes: Uint8Array, signingKey: string) =>
  new TextEncoder().encode(
    `${JSON.stringify(await signManifest(manifestBytes, signingKey), null, 2)}\n`,
  );

async function readIfExists(path: string): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await readFile(path));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

export interface PackOptions {
  /** 署名する秘密鍵（PKCS#8 の base64。uge-ext keygen が作る）。渡すとディレクトリにも signature.json を書く */
  signingKey?: string;
}

/** バンドルのディレクトリに署名（signature.json）を書く。manifest を返す */
export async function signBundleDir(
  bundleDir: string,
  signingKey: string,
): Promise<ExtensionManifest> {
  const manifestBytes = new Uint8Array(await readFile(join(bundleDir, "manifest.json")));
  const manifest = parseExtensionManifest(JSON.parse(new TextDecoder().decode(manifestBytes)));
  await writeFile(
    join(bundleDir, SIGNATURE_FILE),
    await encodeSignature(manifestBytes, signingKey),
  );
  return manifest;
}

/** バンドルのディレクトリを zip にしたバイト列を返す（ディレクトリに署名があれば入れる） */
export async function packBundle(
  bundleDir: string,
  options: PackOptions = {},
): Promise<{ manifest: ExtensionManifest; archive: Uint8Array }> {
  if (options.signingKey) await signBundleDir(bundleDir, options.signingKey);
  const manifestBytes = await readFile(join(bundleDir, "manifest.json"));
  const manifest = parseExtensionManifest(JSON.parse(manifestBytes.toString("utf8")));
  const zippable: Zippable = { "manifest.json": new Uint8Array(manifestBytes) };
  const signature = await readIfExists(join(bundleDir, SIGNATURE_FILE));
  if (signature) zippable[SIGNATURE_FILE] = signature;
  for (const file of Object.keys(manifest.files).sort()) {
    zippable[file] = new Uint8Array(await readFile(join(bundleDir, file)));
  }
  return { manifest, archive: zip(zippable) };
}

/** バンドルのディレクトリを .ugex に書き出す。書いたパスを返す */
export async function packBundleToFile(
  bundleDir: string,
  outFile?: string,
  options: PackOptions = {},
): Promise<string> {
  const { manifest, archive } = await packBundle(bundleDir, options);
  const path = outFile ?? join(bundleDir, "..", archiveFileName(manifest));
  await writeFile(path, archive);
  return path;
}

/** 作った .ugex に署名を入れ直す（中身は変えない。前の署名は置き換える） */
export function signArchive(
  archive: Uint8Array,
  signingKey: string,
): Promise<{ manifest: ExtensionManifest; archive: Uint8Array }> {
  const entries = unzipSync(archive);
  const manifestBytes = entries["manifest.json"];
  if (!manifestBytes) throw new Error("manifest.json is missing from the archive");
  const manifest = parseExtensionManifest(JSON.parse(new TextDecoder().decode(manifestBytes)));
  return encodeSignature(manifestBytes, signingKey).then((signature) => ({
    manifest,
    archive: zip({ ...entries, [SIGNATURE_FILE]: signature }),
  }));
}
