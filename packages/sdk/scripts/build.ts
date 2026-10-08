// packages/sdk/scripts/build.ts
//
// SDK を公開用のパッケージ（@takumi-mr/uge-sdk、GitHub Packages）にする: bun run sdk:build → packages/sdk/dist/
//
// 1. tsc（tsconfig.build.json）で .js と .d.ts を出力する（テスト・雛形・このスクリプトは含めない）
// 2. パッケージ内の import（@engine/sdk/...。ワークスペースの中の名前）を相対パス（./GameRules.js など）に書き換える
//    （公開名は @takumi-mr/uge-sdk なので、自分の名前での import は解決できない）。書き換え残しがあれば失敗させる
// 3. dist/package.json を作る。exports は SDK_PUBLIC_ENTRIES（ホストが共有モジュールとして提供するエントリ）だけにする
//    （それ以外のファイルを import したバンドルはホストで動かないので、import できないようにしておく）
// 4. README.md（README.npm.md）・CHANGELOG.md・LICENSE を置く
//
// 公開は dist/ で `npm publish` する（手順は README.md の「公開」）。
import { cp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SDK_PACKAGE_NAME,
  SDK_PUBLIC_ENTRIES,
  SDK_VERSION,
  SDK_WORKSPACE_NAME,
} from "@engine/sdk/extension/bundle";

const SDK_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

interface SdkPackageJson {
  version: string;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** パッケージ内のパス（"" はルート、"ui"、"GameRules" など）を、ソースのファイル（拡張子なし）にする */
async function entryFile(entry: string): Promise<string> {
  const base = entry === "" ? "index" : entry;
  if (await exists(join(SDK_ROOT, `${base}.ts`))) return base;
  if (await exists(join(SDK_ROOT, base, "index.ts"))) return `${base}/index`;
  throw new Error(`[sdk build] ${SDK_WORKSPACE_NAME}/${entry} does not exist`);
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
}

// from "@engine/sdk/x" / import("@engine/sdk/x") / import "@engine/sdk/x"（.d.ts の import("...") 型も含む）
const SELF_IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])@engine\/sdk(\/[^"']*)?\2/g;

/**
 * 型（.d.ts）のコメントに書いたワークスペースの名前（@engine/sdk/...）を公開名に直す（作者はエディタでこれを読む）。
 * 値としての "@engine/sdk"（共有モジュールの ID・SDK_WORKSPACE_NAME）はホストとの契約なので変えない。コメントの行だけを見る
 */
async function renameInComments(file: string): Promise<void> {
  const code = await readFile(file, "utf8");
  const renamed = code
    .split("\n")
    .map((line) =>
      /^\s*(\/\*\*|\*|\/\/)/.test(line)
        ? line.replaceAll(SDK_WORKSPACE_NAME, SDK_PACKAGE_NAME)
        : line,
    )
    .join("\n");
  if (renamed !== code) await writeFile(file, renamed);
}

/** 出力したファイル 1 つの、パッケージ内への import を相対パスにする */
async function rewriteSelfImports(file: string, outDir: string): Promise<void> {
  const code = await readFile(file, "utf8");
  const targets = new Map<string, string>();
  for (const m of code.matchAll(SELF_IMPORT)) {
    const entry = (m[3] ?? "").replace(/^\//, "");
    if (!targets.has(entry)) targets.set(entry, await entryFile(entry));
  }
  if (targets.size === 0) return;
  const rewritten = code.replace(SELF_IMPORT, (_all, head: string, quote: string, sub?: string) => {
    const target = targets.get((sub ?? "").replace(/^\//, ""))!;
    let rel = relative(dirname(file), join(outDir, `${target}.js`))
      .split(sep)
      .join("/");
    if (!rel.startsWith(".")) rel = `./${rel}`;
    return `${head}${quote}${rel}${quote}`;
  });
  await writeFile(file, rewritten);
}

export interface BuildSdkResult {
  outDir: string;
  packageJson: Record<string, unknown>;
}

/** SDK を outDir（既定 packages/sdk/dist）にビルドする */
export async function buildSdk(outDir: string = join(SDK_ROOT, "dist")): Promise<BuildSdkResult> {
  const pkg = JSON.parse(await readFile(join(SDK_ROOT, "package.json"), "utf8")) as SdkPackageJson;
  if (pkg.version !== SDK_VERSION) {
    throw new Error(
      `[sdk build] package.json version ${pkg.version} differs from SDK_VERSION ${SDK_VERSION}`,
    );
  }

  await rm(outDir, { recursive: true, force: true });
  const tsc = createRequire(join(SDK_ROOT, "package.json")).resolve("typescript/bin/tsc");
  const result = Bun.spawnSync(
    [process.execPath, tsc, "-p", "tsconfig.build.json", "--outDir", outDir],
    { cwd: SDK_ROOT, stdout: "pipe", stderr: "pipe" },
  );
  if (result.exitCode !== 0) {
    throw new Error(
      `[sdk build] tsc failed:\n${result.stdout.toString()}${result.stderr.toString()}`,
    );
  }

  const files = (await listFiles(outDir)).filter((f) => /\.(js|d\.ts)$/.test(f));
  for (const file of files) await rewriteSelfImports(file, outDir);
  for (const file of files.filter((f) => f.endsWith(".d.ts"))) await renameInComments(file);
  for (const file of files) {
    // 値としての "@engine/sdk"（共有モジュールの ID）は残ってよい。import の形をしたものだけを見る
    if (new RegExp(SELF_IMPORT.source).test(await readFile(file, "utf8"))) {
      throw new Error(`[sdk build] ${file} still imports ${SDK_WORKSPACE_NAME}`);
    }
  }

  const exportsMap: Record<string, unknown> = {};
  for (const entry of SDK_PUBLIC_ENTRIES) {
    const file = await entryFile(entry);
    exportsMap[entry === "" ? "." : `./${entry}`] = {
      types: `./${file}.d.ts`,
      import: `./${file}.js`,
    };
  }
  exportsMap["./package.json"] = "./package.json";

  const packageJson: Record<string, unknown> = {
    name: SDK_PACKAGE_NAME,
    version: pkg.version,
    description:
      "Universal Game Engine のゲーム拡張機能を作る SDK（ルール・エンジン・ゲーム画面の契約）",
    license: "MIT",
    type: "module",
    sideEffects: false,
    main: "./index.js",
    types: "./index.d.ts",
    exports: exportsMap,
    peerDependencies: pkg.peerDependencies ?? {},
    peerDependenciesMeta: pkg.peerDependenciesMeta ?? {},
    repository: {
      type: "git",
      url: "git+https://github.com/takumi-mr/UniversalGameEngine.git",
      directory: "packages/sdk",
    },
    publishConfig: { registry: "https://npm.pkg.github.com" },
  };
  await writeFile(join(outDir, "package.json"), `${JSON.stringify(packageJson, null, 2)}\n`);
  await cp(join(SDK_ROOT, "README.npm.md"), join(outDir, "README.md"));
  await cp(join(SDK_ROOT, "CHANGELOG.md"), join(outDir, "CHANGELOG.md"));
  await cp(join(SDK_ROOT, "LICENSE"), join(outDir, "LICENSE"));
  return { outDir, packageJson };
}

if (import.meta.main) {
  try {
    const { outDir, packageJson } = await buildSdk();
    console.log(`✅ ${packageJson.name}@${packageJson.version} → ${outDir}`);
    console.log(`   entries: ${Object.keys(packageJson.exports as object).join(", ")}`);
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
