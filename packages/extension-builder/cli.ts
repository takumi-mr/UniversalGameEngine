#!/usr/bin/env node
// packages/extension-builder/cli.ts
//
// uge-ext init <ディレクトリ> [--template <id>] [--name <package name>] [--type <game_type>] [--title <表示名>] [--minimal]
//   SDK の雛形から拡張機能のプロジェクトを作る（@takumi-mr/uge-sdk を使う、リポジトリの外の作者向け）。
//   雛形は --template で選ぶ（既定は basic = 石取り。一覧は uge-ext init --list-templates）。
//   型名・CSS のクラス・表示名は type から作る。--minimal は強化学習用の変換と効果音を入れない。
// uge-ext build <拡張機能のディレクトリ> [--out <出力先>] [--pack [<.ugex のパス>]]
//   拡張機能をホストが実行時に読み込めるバンドル（manifest.json + index.js + chunks/ + css + server/）にする。
//   出力先の既定は <拡張機能のディレクトリ>/dist。--pack を付けると、管理画面からアップロードする .ugex も作る
//   （既定は出力先の隣に <id>-<version>.ugex）。
// uge-ext check <拡張機能のディレクトリ> [--out <出力先>]
//   ビルドして、ホストがインストール時に行う適合性テストを手元で走らせる（通らなければ終了コード 1）。
// uge-ext pack <バンドルのディレクトリ> [--out <.ugex のパス>] [--sign-key <秘密鍵のファイル> | --sign]
//   ビルド済みのバンドルを .ugex にする。--sign-key（または --sign で環境変数 UGE_SIGNING_KEY）で署名する。
//   build --pack にも同じ --sign-key / --sign を付けられる。
// uge-ext audit <拡張機能のディレクトリ> [--json [<file>]]
//   ソースに、ブラウザで動かして困ること（外への通信・ストレージ・HTML の差し込み）や、レビューを効かなくする書き方
//   （eval・名前を組み立てたグローバルの参照・constructor・難読化）が無いかを決まりで調べる（audit.ts）。見つかれば終了コード 1。
// uge-ext keygen [--out <秘密鍵のファイル>]
//   署名の鍵を作る（既定 ./uge-signing-key.txt。上書きしない）。公開鍵をホストの EXTENSION_TRUSTED_KEYS に入れる。
// uge-ext sign <バンドルのディレクトリ | .ugex> [--sign-key <秘密鍵のファイル> | --sign]
//   ビルド済みのバンドル（signature.json を書く）・作った .ugex（中に入れ直す）に署名する。
// uge-ext dev <拡張機能のディレクトリ> [--port <番号>] [--host <ホスト>]
//   開発サーバー。ホスト無しにブラウザで遊びながら作る（保存するとビルドし直して同じ局面に戻る。dev.ts）。
// uge-ext tournament <拡張機能のディレクトリ> [--game <type>] [--agent <spec>]... [--games <n>] [--players <n>] [--seed <s>]
//   AI（random / mcts[:反復] / minimax[:深さ]）を総当たりで対戦させ、AI × AI の利得の表・Elo・メタゲームの均衡を出す（tournament.ts）。
// uge-ext analyze <拡張機能のディレクトリ> [--game <type>] [--games <n>] [--players <n>] [--seed <s>]
//                 [--max-steps <n>] [--skill <n>] [--mirror <n>] [--iterations <n>]
//                 [--option <key>=<value>]... [--sweep <key>[=<v1>,<v2>,...]] [--json [<file>]]
//   ゲームを自動で対局させ、複雑さ・公平さ・戦略性を数で表す（analyze.ts）。--sweep で options の値ごとに比べる。
// uge-ext repo-index <.ugex | ディレクトリ>... [--out <カタログ>] [--name <名前>] [--description <説明>]
//                    [--base-url <URL>] [--merge]
//   .ugex から拡張機能のリポジトリ（ストア）のカタログ（既定 ./uge-repository.json）を作る（repoIndex.ts）。
//   カタログと .ugex を静的なサイトに置くと、ホストの管理画面の「ストア」から探してインストールできる。
//   --base-url は .ugex の URL の頭（無ければカタログからの相対パス）、--merge は既存のカタログの版を残す。
//
// インストールは、.ugex を管理画面（/admin/extensions）からアップロードするか、
// 出力先のディレクトリをホストの EXTENSIONS_DIR（既定 <リポジトリ>/installed-extensions）の下に置いて再起動する。
// ワークスペースの中では `bun run ext:build`、公開版（@takumi-mr/uge-extension-builder）は Node で動く。
import { existsSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildExtension } from "@engine/extension-builder/build";
import { checkExtension, formatReports } from "@engine/extension-builder/check";
import {
  BUILDER_VERSION,
  DEFAULT_TEMPLATE,
  initExtension,
  listTemplates,
} from "@engine/extension-builder/init";
import { packBundleToFile, signArchive, signBundleDir } from "@engine/extension-builder/pack";
import { auditExtension, formatAudit } from "@engine/extension-builder/audit";
import { generateSigningKey, importSigningKey } from "@engine/sdk/extension/signature";
import { startDevServer } from "@engine/extension-builder/dev";
import { REPOSITORY_INDEX_FILE } from "@engine/sdk/extension/repository";
import { writeRepositoryIndex } from "@engine/extension-builder/repoIndex";
import {
  analyzeExtension,
  formatAnalysis,
  formatSweep,
  parseOptionValue,
  type AnalyzeRequest,
} from "@engine/extension-builder/analyze";
import {
  formatTournament,
  parseAgentSpec,
  tournamentExtension,
  type TournamentRequest,
} from "@engine/extension-builder/tournament";

const COMMANDS = [
  "init",
  "build",
  "check",
  "audit",
  "pack",
  "dev",
  "analyze",
  "tournament",
  "keygen",
  "sign",
  "repo-index",
] as const;
type Command = (typeof COMMANDS)[number];

/** 使い方を出して終わる。--help で求められたときは標準出力・終了コード 0、引数の誤りなら標準エラー・2 */
function usage(requested = false): never {
  (requested ? console.log : console.error)(
    `uge-ext ${BUILDER_VERSION}\n` +
      "usage: uge-ext init <dir> [--template <id>] [--name <package-name>] [--type <game_type>]\n" +
      "                    [--title <name>] [--minimal]\n" +
      "       uge-ext init --list-templates\n" +
      "       uge-ext build <extension-dir> [--out <dir>] [--pack [<file.ugex>]] [--sign-key <file> | --sign]\n" +
      "       uge-ext check <extension-dir> [--out <dir>]\n" +
      "       uge-ext audit <extension-dir> [--json [<file>]]\n" +
      "       uge-ext pack <bundle-dir> [--out <file.ugex>] [--sign-key <file> | --sign]\n" +
      "       uge-ext keygen [--out <key-file>]\n" +
      "       uge-ext sign <bundle-dir | file.ugex> [--sign-key <file> | --sign]\n" +
      "       uge-ext dev <extension-dir> [--port <port>] [--host <host>]\n" +
      "       uge-ext analyze <extension-dir> [--game <type>] [--games <n>] [--players <n>] [--seed <s>]\n" +
      "                       [--max-steps <n>] [--skill <n>] [--mirror <n>] [--iterations <n>]\n" +
      "                       [--option <key>=<value>]... [--sweep <key>[=<v1>,<v2>,...]] [--json [<file>]]\n" +
      "       uge-ext tournament <extension-dir> [--game <type>] [--agent <spec>]... [--games <n>] [--players <n>]\n" +
      "                          [--seed <s>] [--max-steps <n>] [--iterations <n>] [--option <key>=<value>]... [--json [<file>]]\n" +
      "                          (spec: random | mcts[:iterations] | minimax[:depth]; default: random mcts:50 mcts:400)\n" +
      "       uge-ext repo-index <file.ugex | dir>... [--out <index.json>] [--name <name>]\n" +
      "                          [--description <text>] [--base-url <url>] [--merge]",
  );
  process.exit(requested ? 0 : 2);
}

/**
 * 雛形を並べたディレクトリ: 公開版は cli.js の隣の templates/（scripts/build.ts がコピーする）、
 * ワークスペースでは packages/sdk/templates
 */
function templatesDir(): string {
  const candidates = [
    new URL("./templates/", import.meta.url),
    new URL("../sdk/templates/", import.meta.url),
  ].map((url) => fileURLToPath(url));
  const found = candidates.find((dir) => existsSync(dir));
  if (!found) throw new Error("The extension templates are missing from this builder");
  return found;
}

/**
 * プレイグラウンド（uge-ext dev が配る静的ページ）の場所: 公開版は cli.js の隣の playground-dist/
 * （scripts/build.ts が作る）。ワークスペースでは、無いか古ければソースからビルドする
 */
async function playgroundDir(): Promise<string> {
  const bundled = fileURLToPath(new URL("./playground-dist/", import.meta.url));
  if (existsSync(join(bundled, "index.html"))) return bundled;
  const { buildPlayground, newestSourceMtime } =
    await import("@engine/extension-builder/playground/build");
  const cache = fileURLToPath(new URL("./node_modules/.cache/uge-playground/", import.meta.url));
  const index = join(cache, "index.html");
  const built = existsSync(index) ? (await stat(index)).mtimeMs : 0;
  if (built < (await newestSourceMtime())) {
    console.log("🛠  building the playground (first run in the workspace)…");
    await buildPlayground(cache);
  }
  return cache;
}

const [rawCommand, ...rest] = process.argv.slice(2);
if (rawCommand === "--version" || rawCommand === "-v") {
  console.log(BUILDER_VERSION);
  process.exit(0);
}
if (rawCommand === "--help" || rawCommand === "-h" || rawCommand === "help") usage(true);
if (!COMMANDS.includes(rawCommand as Command)) usage();
const command = rawCommand as Command;

let target: string | undefined;
let outPath: string | undefined;
let pack = false;
let packPath: string | undefined;
let name: string | undefined;
let type: string | undefined;
let title: string | undefined;
let minimal = false;
let template: string | undefined;
let listTemplatesOnly = false;
let signKeyPath: string | undefined;
let signFromEnv = false;
let port: number | undefined;
let host: string | undefined;
const analyze: AnalyzeRequest = { config: {} };
const tournament: TournamentRequest = { config: {} };
let json = false;
let jsonPath: string | undefined;
/** repo-index の入力（.ugex かディレクトリ。複数） */
const inputs: string[] = [];
let description: string | undefined;
let baseUrl: string | undefined;
let merge = false;
/** analyze の数の引数 */
const count = (value: string | undefined): number => {
  const n = Number(value ?? usage());
  if (!Number.isInteger(n) || n < 0) usage();
  return n;
};
/** key=value を分ける（= の無い key は value を undefined に） */
const splitPair = (text: string): [string, string | undefined] => {
  const at = text.indexOf("=");
  return at < 0 ? [text, undefined] : [text.slice(0, at), text.slice(at + 1)];
};
/** 署名の引数を受け付けるコマンド */
const SIGNING_COMMANDS: ReadonlySet<Command> = new Set(["build", "pack", "sign"]);
for (let i = 0; i < rest.length; i++) {
  const arg = rest[i]!;
  if (arg === "--out" && command !== "init") outPath = rest[++i] ?? usage();
  else if (arg === "--name" && (command === "init" || command === "repo-index"))
    name = rest[++i] ?? usage();
  else if (arg === "--description" && command === "repo-index") description = rest[++i] ?? usage();
  else if (arg === "--base-url" && command === "repo-index") baseUrl = rest[++i] ?? usage();
  else if (arg === "--merge" && command === "repo-index") merge = true;
  else if (command === "repo-index" && !arg.startsWith("--")) {
    inputs.push(arg);
    target ??= arg;
  } else if (arg === "--type" && command === "init") type = rest[++i] ?? usage();
  else if (arg === "--title" && command === "init") title = rest[++i] ?? usage();
  else if (arg === "--minimal" && command === "init") minimal = true;
  else if (arg === "--template" && command === "init") template = rest[++i] ?? usage();
  else if (arg === "--list-templates" && command === "init") listTemplatesOnly = true;
  else if (arg === "--sign-key" && SIGNING_COMMANDS.has(command))
    signKeyPath = rest[++i] ?? usage();
  else if (arg === "--sign" && SIGNING_COMMANDS.has(command)) signFromEnv = true;
  else if (arg === "--port" && command === "dev") port = Number(rest[++i] ?? usage());
  else if (arg === "--host" && command === "dev") host = rest[++i] ?? usage();
  else if (command === "analyze" && arg === "--game") analyze.type = rest[++i] ?? usage();
  else if (command === "analyze" && arg === "--games") analyze.config.games = count(rest[++i]);
  else if (command === "analyze" && arg === "--players") analyze.config.players = count(rest[++i]);
  else if (command === "analyze" && arg === "--seed") analyze.config.seed = rest[++i] ?? usage();
  else if (command === "analyze" && arg === "--max-steps")
    analyze.config.maxSteps = count(rest[++i]);
  else if (command === "analyze" && arg === "--skill") analyze.config.skillGames = count(rest[++i]);
  else if (command === "analyze" && arg === "--mirror")
    analyze.config.mirrorGames = count(rest[++i]);
  else if (command === "analyze" && arg === "--iterations")
    analyze.config.mctsIterations = count(rest[++i]);
  else if (command === "analyze" && arg === "--option") {
    const [key, value] = splitPair(rest[++i] ?? usage());
    if (value === undefined) usage();
    analyze.config.options = { ...analyze.config.options, [key]: parseOptionValue(value) };
  } else if (command === "analyze" && arg === "--sweep") {
    const [key, values] = splitPair(rest[++i] ?? usage());
    analyze.sweep = { key, values: values?.split(",").map(parseOptionValue) };
  } else if (command === "tournament" && arg === "--game") tournament.type = rest[++i] ?? usage();
  else if (command === "tournament" && arg === "--agent") {
    const spec = parseAgentSpec(rest[++i] ?? usage());
    tournament.config.agents = [...(tournament.config.agents ?? []), spec];
  } else if (command === "tournament" && arg === "--games")
    tournament.config.gamesPerPairing = count(rest[++i]);
  else if (command === "tournament" && arg === "--players")
    tournament.config.players = count(rest[++i]);
  else if (command === "tournament" && arg === "--seed")
    tournament.config.seed = rest[++i] ?? usage();
  else if (command === "tournament" && arg === "--max-steps")
    tournament.config.maxSteps = count(rest[++i]);
  else if (command === "tournament" && arg === "--iterations")
    tournament.config.mctsIterations = count(rest[++i]);
  else if (command === "tournament" && arg === "--option") {
    const [key, value] = splitPair(rest[++i] ?? usage());
    if (value === undefined) usage();
    tournament.config.options = { ...tournament.config.options, [key]: parseOptionValue(value) };
  } else if (
    (command === "analyze" || command === "tournament" || command === "audit") &&
    arg === "--json"
  ) {
    json = true;
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith("--") && target !== undefined) jsonPath = rest[++i];
  } else if (arg === "--pack" && command === "build") {
    pack = true;
    // 次の引数が値（-- で始まらない）ならパス
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith("--") && target !== undefined) packPath = rest[++i];
  } else if (!target && !arg.startsWith("--")) target = arg;
  else usage();
}
// keygen と init --list-templates は対象を取らない
if (!target && command !== "keygen" && !listTemplatesOnly) usage();

/**
 * 署名の鍵（--sign-key のファイル、--sign なら環境変数 UGE_SIGNING_KEY）。どちらも無ければ undefined。
 * sign は鍵が要る
 */
async function signingKey(): Promise<string | undefined> {
  if (signKeyPath) return (await readFile(signKeyPath, "utf8")).trim();
  if (signFromEnv) {
    const fromEnv = process.env.UGE_SIGNING_KEY?.trim();
    if (!fromEnv)
      throw new Error("--sign needs the signing key in the UGE_SIGNING_KEY environment variable");
    return fromEnv;
  }
  return undefined;
}

async function describeKey(key: string): Promise<string> {
  return (await importSigningKey(key)).keyId;
}

try {
  switch (command) {
    case "init": {
      if (listTemplatesOnly) {
        const templates = await listTemplates(templatesDir());
        const width = Math.max(...templates.map((t) => t.manifest.id.length));
        for (const { manifest } of templates) {
          const mark = manifest.id === DEFAULT_TEMPLATE ? " (default)" : "";
          console.log(`${manifest.id.padEnd(width)}  ${manifest.description}${mark}`);
        }
        break;
      }
      const result = await initExtension({
        dir: target!,
        templatesDir: templatesDir(),
        template,
        name,
        type,
        title,
        minimal,
      });
      console.log(
        `✅ ${result.name}（game: ${result.type}, template: ${result.template}）→ ${result.dir}`,
      );
      for (const file of result.files) console.log(`   ${file}`);
      // 次の手順は、作ったディレクトリの名前を入れて出す（今いる場所からの相対パス）
      const dir = relative(process.cwd(), result.dir) || ".";
      console.log(`\n次に: cd ${dir} && npm install && npm run dev`);
      console.log(
        "     （npm test / npm run check / npm run audit / npm run analyze / npm run build も使えます）",
      );
      break;
    }
    case "pack": {
      const key = await signingKey();
      console.log(`📦 ${await packBundleToFile(target!, outPath, { signingKey: key })}`);
      if (key) console.log(`🔏 signed with key ${await describeKey(key)}`);
      break;
    }
    case "keygen": {
      const out = outPath ?? "uge-signing-key.txt";
      if (existsSync(out))
        throw new Error(`${out} already exists (choose another path with --out)`);
      const key = await generateSigningKey();
      await writeFile(out, `${key.privateKey}\n`, { mode: 0o600 });
      console.log(`🔑 private key → ${out}（秘密。リポジトリに入れず、CI の Secret などに置く）`);
      console.log(`   key id: ${key.keyId}`);
      console.log(`   public key: ${key.publicKey}`);
      console.log(`\nホストに信頼させる: EXTENSION_TRUSTED_KEYS=<名前>:${key.publicKey}`);
      break;
    }
    case "sign": {
      const key = await signingKey();
      if (!key)
        throw new Error("sign needs a key: --sign-key <file> or --sign with UGE_SIGNING_KEY");
      if (target!.endsWith(".ugex")) {
        const signed = await signArchive(new Uint8Array(await readFile(target!)), key);
        await writeFile(outPath ?? target!, signed.archive);
        console.log(
          `🔏 ${signed.manifest.id}@${signed.manifest.version} → ${outPath ?? target}（key ${await describeKey(key)}）`,
        );
      } else {
        const manifest = await signBundleDir(target!, key);
        console.log(
          `🔏 ${manifest.id}@${manifest.version} → ${join(target!, "signature.json")}（key ${await describeKey(key)}）`,
        );
      }
      break;
    }
    case "build": {
      const result = await buildExtension({ root: target!, outDir: outPath });
      const games = result.manifest.games.map((g) => `${g.type}@${g.version}`).join(", ");
      console.log(`✅ ${result.manifest.id}@${result.manifest.version} → ${result.outDir}`);
      console.log(`   games: ${games}（SDK ${result.manifest.sdk}）`);
      console.log(`   files: ${Object.keys(result.manifest.files).length}`);
      const key = await signingKey();
      if (pack) {
        console.log(`📦 ${await packBundleToFile(result.outDir, packPath, { signingKey: key })}`);
      } else if (key) {
        await signBundleDir(result.outDir, key);
      }
      if (key) console.log(`🔏 signed with key ${await describeKey(key)}`);
      break;
    }
    case "repo-index": {
      const out = outPath ?? REPOSITORY_INDEX_FILE;
      const result = await writeRepositoryIndex({
        inputs,
        outFile: out,
        name,
        description,
        baseUrl,
        merge,
      });
      for (const warning of result.warnings) console.warn(`⚠️  ${warning}`);
      const versions = result.index.extensions.reduce((n, e) => n + e.versions.length, 0);
      console.log(
        `🗂  ${out}（${result.index.extensions.length} extensions, ${versions} versions; added ${result.added.length}）`,
      );
      for (const key of result.added) console.log(`   ${key}`);
      break;
    }
    case "check": {
      const result = await checkExtension({ root: target!, outDir: outPath });
      console.log(formatReports(result.reports));
      if (!result.ok) {
        console.error("❌ The conformance tests failed; the host will refuse to install this.");
        process.exit(1);
      }
      console.log("✅ All games passed the conformance tests.");
      break;
    }
    case "audit": {
      const report = await auditExtension({ root: target! });
      if (json && !jsonPath) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(formatAudit(report));
        if (jsonPath) await writeFile(jsonPath, JSON.stringify(report, null, 2));
      }
      if (!report.ok) {
        console.error("❌ The audit found code that the reviewers should not have to trust.");
        process.exit(1);
      }
      console.log("✅ No findings (review the allowed lines and the bundled packages above).");
      break;
    }
    case "analyze": {
      // 進み具合は標準エラーに出す（標準出力は報告だけにして、--json をパイプで渡せるように）
      let shown = -1;
      const result = await analyzeExtension({ root: target!, outDir: outPath }, analyze, {
        onProgress: (p) => {
          const percent = Math.floor(p.fraction * 100);
          if (percent === shown || !process.stderr.isTTY) return;
          shown = percent;
          process.stderr.write(`\r⏳ ${percent}% (${p.phase} ${p.done}/${p.total})   `);
        },
      });
      if (process.stderr.isTTY) process.stderr.write("\r\x1b[K");
      const text =
        result.kind === "single" ? formatAnalysis(result.report) : formatSweep(result.report);
      const body = JSON.stringify(result.report, null, 2);
      if (json && !jsonPath) {
        console.log(body);
      } else {
        console.log(text);
        if (jsonPath) {
          await writeFile(jsonPath, body);
          console.log(`💾 ${jsonPath}`);
        }
      }
      break;
    }
    case "tournament": {
      let shown = -1;
      const report = await tournamentExtension({ root: target!, outDir: outPath }, tournament, {
        onProgress: (p) => {
          const percent = Math.floor((p.done / p.total) * 100);
          if (percent === shown || !process.stderr.isTTY) return;
          shown = percent;
          process.stderr.write(`\r⏳ ${percent}% (${p.done}/${p.total})   `);
        },
      });
      if (process.stderr.isTTY) process.stderr.write("\r\x1b[K");
      const body = JSON.stringify(report, null, 2);
      if (json && !jsonPath) {
        console.log(body);
      } else {
        console.log(formatTournament(report));
        if (jsonPath) {
          await writeFile(jsonPath, body);
          console.log(`💾 ${jsonPath}`);
        }
      }
      break;
    }
    case "dev": {
      const server = await startDevServer({
        root: target!,
        playgroundDir: await playgroundDir(),
        port: port !== undefined && Number.isInteger(port) ? port : undefined,
        host,
      });
      console.log(`🎲 uge-ext dev → ${server.url}`);
      console.log(
        "   ファイルを保存するとビルドし直し、ブラウザはページを読み込み直さずに同じ局面へ差し替えます（Ctrl+C で終了）",
      );
      const stop = () => void server.close().then(() => process.exit(0));
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      break;
    }
  }
} catch (err) {
  console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
