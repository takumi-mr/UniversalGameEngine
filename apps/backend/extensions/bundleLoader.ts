// apps/backend/extensions/bundleLoader.ts
//
// 管理画面からのバンドル（ストアのアーカイブ）をディスクに展開する部品。
// ディスクのバンドルの読み込みは @engine/extension-host/bundleDir（AI ワーカー・学習サーバーと共有）。
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ExtensionManifest } from "@engine/sdk/extension/bundle";
import type { UnpackedBundle } from "@engine/backend/extensions/archive";

/**
 * 展開済みの（archive.ts で検査した）バンドルをディスクに書き出す。
 * いったん隣の一時ディレクトリに書いてから置き換えるので、途中で落ちても中途半端なバンドルは残らない
 */
export async function writeUnpackedBundle(bundle: UnpackedBundle, root: string): Promise<void> {
  const staging = `${root}.staging-${process.pid}-${Date.now()}`;
  await rm(staging, { recursive: true, force: true });
  for (const [path, data] of bundle.files) {
    const file = join(staging, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data);
  }
  await rm(root, { recursive: true, force: true });
  await mkdir(dirname(root), { recursive: true });
  await rename(staging, root);
}

/** ストアのバンドルを展開する置き場所の名前（id・バージョン・アーカイブのハッシュごとに別） */
export function cacheDirName(manifest: Pick<ExtensionManifest, "id" | "version">, sha256: string) {
  const id = manifest.id.replace(/^@/, "").replace(/[^A-Za-z0-9._-]+/g, "-");
  return `${id}-${manifest.version}-${sha256.slice(0, 12)}`;
}
