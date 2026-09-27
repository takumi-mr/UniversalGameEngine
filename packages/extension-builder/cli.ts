#!/usr/bin/env bun
// packages/extension-builder/cli.ts
//
// uge-ext build <拡張機能のディレクトリ> [--out <出力先>]
//   拡張機能をホストが実行時に読み込めるバンドル（manifest.json + index.js + chunks/ + css）にする。
//   出力先の既定は <拡張機能のディレクトリ>/dist。
//   インストールは出力先のディレクトリをホストの EXTENSIONS_DIR（既定 <リポジトリ>/installed-extensions）の下に置く。
import { buildExtension } from "@engine/extension-builder/build";

function usage(): never {
  console.error("usage: uge-ext build <extension-dir> [--out <dir>]");
  process.exit(2);
}

const [command, ...rest] = process.argv.slice(2);
if (command !== "build") usage();
let root: string | undefined;
let outDir: string | undefined;
for (let i = 0; i < rest.length; i++) {
  const arg = rest[i]!;
  if (arg === "--out") outDir = rest[++i] ?? usage();
  else if (!root) root = arg;
  else usage();
}
if (!root) usage();

try {
  const result = await buildExtension({ root, outDir });
  const games = result.manifest.games.map((g) => `${g.type}@${g.version}`).join(", ");
  console.log(`✅ ${result.manifest.id}@${result.manifest.version} → ${result.outDir}`);
  console.log(`   games: ${games}`);
  console.log(`   files: ${Object.keys(result.manifest.files).length}`);
} catch (err) {
  console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
