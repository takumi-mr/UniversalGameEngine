#!/usr/bin/env bun
// packages/extension-builder/cli.ts
//
// uge-ext build <拡張機能のディレクトリ> [--out <出力先>] [--pack [<.ugex のパス>]]
//   拡張機能をホストが実行時に読み込めるバンドル（manifest.json + index.js + chunks/ + css + server/）にする。
//   出力先の既定は <拡張機能のディレクトリ>/dist。--pack を付けると、管理画面からアップロードする .ugex も作る
//   （既定は出力先の隣に <id>-<version>.ugex）。
// uge-ext pack <バンドルのディレクトリ> [--out <.ugex のパス>]
//   ビルド済みのバンドルを .ugex にする。
//
// インストールは、.ugex を管理画面（/admin/extensions）からアップロードするか、
// 出力先のディレクトリをホストの EXTENSIONS_DIR（既定 <リポジトリ>/installed-extensions）の下に置いて再起動する。
import { buildExtension } from "@engine/extension-builder/build";
import { packBundleToFile } from "@engine/extension-builder/pack";

function usage(): never {
  console.error(
    "usage: uge-ext build <extension-dir> [--out <dir>] [--pack [<file.ugex>]]\n" +
      "       uge-ext pack <bundle-dir> [--out <file.ugex>]",
  );
  process.exit(2);
}

const [command, ...rest] = process.argv.slice(2);
if (command !== "build" && command !== "pack") usage();
let target: string | undefined;
let outPath: string | undefined;
let pack = false;
let packPath: string | undefined;
for (let i = 0; i < rest.length; i++) {
  const arg = rest[i]!;
  if (arg === "--out") outPath = rest[++i] ?? usage();
  else if (arg === "--pack" && command === "build") {
    pack = true;
    // 次の引数が値（-- で始まらない）ならパス
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith("--") && target !== undefined) packPath = rest[++i];
  } else if (!target) target = arg;
  else usage();
}
if (!target) usage();

try {
  if (command === "pack") {
    const file = await packBundleToFile(target, outPath);
    console.log(`📦 ${file}`);
  } else {
    const result = await buildExtension({ root: target, outDir: outPath });
    const games = result.manifest.games.map((g) => `${g.type}@${g.version}`).join(", ");
    console.log(`✅ ${result.manifest.id}@${result.manifest.version} → ${result.outDir}`);
    console.log(`   games: ${games}`);
    console.log(`   files: ${Object.keys(result.manifest.files).length}`);
    if (pack) console.log(`📦 ${await packBundleToFile(result.outDir, packPath)}`);
  }
} catch (err) {
  console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
