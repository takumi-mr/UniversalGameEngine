// packages/extension-builder/pack.ts
//
// ビルド済みのバンドル（buildExtension の出力ディレクトリ）を、管理画面からアップロードできる 1 ファイル（.ugex = zip）にする。
// 入れるのは manifest.json と manifest.files に載っているファイルだけ（出力先に紛れ込んだ他のファイルは入れない）。
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { zipSync, type Zippable } from "fflate";
import { parseExtensionManifest, type ExtensionManifest } from "@engine/sdk/extension/bundle";

/** .ugex のファイル名（@scope/name@1.2.3 → scope-name-1.2.3.ugex） */
export function archiveFileName(manifest: Pick<ExtensionManifest, "id" | "version">): string {
  const base = manifest.id.replace(/^@/, "").replace(/[^A-Za-z0-9._-]+/g, "-");
  return `${base}-${manifest.version}.ugex`;
}

/** バンドルのディレクトリを zip にしたバイト列を返す */
export async function packBundle(
  bundleDir: string,
): Promise<{ manifest: ExtensionManifest; archive: Uint8Array }> {
  const manifestBytes = await readFile(join(bundleDir, "manifest.json"));
  const manifest = parseExtensionManifest(JSON.parse(manifestBytes.toString("utf8")));
  const zippable: Zippable = { "manifest.json": new Uint8Array(manifestBytes) };
  for (const file of Object.keys(manifest.files).sort()) {
    zippable[file] = new Uint8Array(await readFile(join(bundleDir, file)));
  }
  // 更新日時を固定して、同じバンドルからは同じバイト列ができるようにする
  const archive = zipSync(zippable, { level: 9, mtime: new Date("2000-01-01T00:00:00Z") });
  return { manifest, archive };
}

/** バンドルのディレクトリを .ugex に書き出す。書いたパスを返す */
export async function packBundleToFile(bundleDir: string, outFile?: string): Promise<string> {
  const { manifest, archive } = await packBundle(bundleDir);
  const path = outFile ?? join(bundleDir, "..", archiveFileName(manifest));
  await writeFile(path, archive);
  return path;
}
