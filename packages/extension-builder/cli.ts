#!/usr/bin/env node
// packages/extension-builder/cli.ts
//
// uge-ext init <ディレクトリ> [--name <package name>] [--type <game_type>]
//   SDK の雛形（石取り）から拡張機能のプロジェクトを作る（@takumi-mr/uge-sdk を使う、リポジトリの外の作者向け）。
// uge-ext build <拡張機能のディレクトリ> [--out <出力先>] [--pack [<.ugex のパス>]]
//   拡張機能をホストが実行時に読み込めるバンドル（manifest.json + index.js + chunks/ + css + server/）にする。
//   出力先の既定は <拡張機能のディレクトリ>/dist。--pack を付けると、管理画面からアップロードする .ugex も作る
//   （既定は出力先の隣に <id>-<version>.ugex）。
// uge-ext check <拡張機能のディレクトリ> [--out <出力先>]
//   ビルドして、ホストがインストール時に行う適合性テストを手元で走らせる（通らなければ終了コード 1）。
// uge-ext pack <バンドルのディレクトリ> [--out <.ugex のパス>]
//   ビルド済みのバンドルを .ugex にする。
//
// インストールは、.ugex を管理画面（/admin/extensions）からアップロードするか、
// 出力先のディレクトリをホストの EXTENSIONS_DIR（既定 <リポジトリ>/installed-extensions）の下に置いて再起動する。
// ワークスペースの中では `bun run ext:build`、公開版（@takumi-mr/uge-extension-builder）は Node で動く。
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildExtension } from "@engine/extension-builder/build";
import { checkExtension, formatReports } from "@engine/extension-builder/check";
import { BUILDER_VERSION, initExtension } from "@engine/extension-builder/init";
import { packBundleToFile } from "@engine/extension-builder/pack";

const COMMANDS = ["init", "build", "check", "pack"] as const;
type Command = (typeof COMMANDS)[number];

function usage(): never {
  console.error(
    `uge-ext ${BUILDER_VERSION}\n` +
      "usage: uge-ext init <dir> [--name <package-name>] [--type <game_type>]\n" +
      "       uge-ext build <extension-dir> [--out <dir>] [--pack [<file.ugex>]]\n" +
      "       uge-ext check <extension-dir> [--out <dir>]\n" +
      "       uge-ext pack <bundle-dir> [--out <file.ugex>]",
  );
  process.exit(2);
}

/**
 * 雛形の場所: 公開版は cli.js の隣の template/（scripts/build.ts がコピーする）、
 * ワークスペースでは packages/sdk/templates/game-extension
 */
function templateDir(): string {
  const candidates = [
    new URL("./template/", import.meta.url),
    new URL("../sdk/templates/game-extension/", import.meta.url),
  ].map((url) => fileURLToPath(url));
  const found = candidates.find((dir) => existsSync(dir));
  if (!found) throw new Error("The extension template is missing from this builder");
  return found;
}

const [rawCommand, ...rest] = process.argv.slice(2);
if (rawCommand === "--version" || rawCommand === "-v") {
  console.log(BUILDER_VERSION);
  process.exit(0);
}
if (!COMMANDS.includes(rawCommand as Command)) usage();
const command = rawCommand as Command;

let target: string | undefined;
let outPath: string | undefined;
let pack = false;
let packPath: string | undefined;
let name: string | undefined;
let type: string | undefined;
for (let i = 0; i < rest.length; i++) {
  const arg = rest[i]!;
  if (arg === "--out" && command !== "init") outPath = rest[++i] ?? usage();
  else if (arg === "--name" && command === "init") name = rest[++i] ?? usage();
  else if (arg === "--type" && command === "init") type = rest[++i] ?? usage();
  else if (arg === "--pack" && command === "build") {
    pack = true;
    // 次の引数が値（-- で始まらない）ならパス
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith("--") && target !== undefined) packPath = rest[++i];
  } else if (!target && !arg.startsWith("--")) target = arg;
  else usage();
}
if (!target) usage();

try {
  switch (command) {
    case "init": {
      const result = await initExtension({ dir: target, templateDir: templateDir(), name, type });
      console.log(`✅ ${result.name}（game: ${result.type}）→ ${result.dir}`);
      for (const file of result.files) console.log(`   ${file}`);
      console.log("\n次に: cd <dir> && npm install && npm run check");
      break;
    }
    case "pack": {
      console.log(`📦 ${await packBundleToFile(target, outPath)}`);
      break;
    }
    case "build": {
      const result = await buildExtension({ root: target, outDir: outPath });
      const games = result.manifest.games.map((g) => `${g.type}@${g.version}`).join(", ");
      console.log(`✅ ${result.manifest.id}@${result.manifest.version} → ${result.outDir}`);
      console.log(`   games: ${games}（SDK ${result.manifest.sdk}）`);
      console.log(`   files: ${Object.keys(result.manifest.files).length}`);
      if (pack) console.log(`📦 ${await packBundleToFile(result.outDir, packPath)}`);
      break;
    }
    case "check": {
      const result = await checkExtension({ root: target, outDir: outPath });
      console.log(formatReports(result.reports));
      if (!result.ok) {
        console.error("❌ The conformance tests failed; the host will refuse to install this.");
        process.exit(1);
      }
      console.log("✅ All games passed the conformance tests.");
      break;
    }
  }
} catch (err) {
  console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
