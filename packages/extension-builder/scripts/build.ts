// packages/extension-builder/scripts/build.ts
//
// ビルダーを公開用のパッケージ（@takumi-mr/uge-extension-builder、GitHub Packages）にする:
// bun run builder:build → packages/extension-builder/dist/
//
// 1. cli.ts と testing.ts（テストの道具。公開名 @takumi-mr/uge-extension-builder/testing）を Node 向けの ESM にまとめる
//    （Bun.build）。ワークスペースのコード（SDK・エンジン・適合性テスト）は同梱し、外部のライブラリ（vite など）は
//    依存として残す。作者のプロジェクトにはエンジンを入れずに uge-ext check とテストが動く
// 2. testing.ts の型（testing.d.ts）を作る。公開する型は SDK の型だけなので、SDK の import を公開名に直す
// 3. uge-ext dev のプレイグラウンド（静的ページ）を playground-dist/ にビルドする
// 4. 雛形（packages/sdk/templates/<雛形>/ の template.json と init で使うファイル）を templates/<id>/ にコピーする
// 5. dist/package.json（bin: uge-ext、exports: ./testing）、README.md（README.npm.md）・CHANGELOG.md・LICENSE を置く
//
// 公開は dist/ で `npm publish` する（手順は README.md の「公開」）。
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { SDK_PACKAGE_NAME, SDK_VERSION, SDK_WORKSPACE_NAME } from "@engine/sdk/extension/bundle";
import { buildPlayground } from "@engine/extension-builder/playground/build";
import {
  BUILDER_PACKAGE_NAME,
  BUILDER_VERSION,
  PROJECT_DEPENDENCY_RANGES,
  listTemplates,
  templateSourceFiles,
} from "@engine/extension-builder/init";

const BUILDER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATES_ROOT = resolve(BUILDER_ROOT, "../sdk/templates");

/** 同梱せずに依存として残すもの（公開用の package.json の dependencies / peerDependencies になる） */
const RUNTIME_DEPENDENCIES = [
  "vite",
  "@vitejs/plugin-vue",
  "@babel/parser",
  "es-module-lexer",
  "fflate",
  "zod",
];

interface BuilderPackageJson {
  version: string;
  description: string;
  dependencies: Record<string, string>;
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
}

/**
 * testing.ts の型（d.ts）。公開する型は SDK の型と自分の型だけで書いてあるので、1 ファイルだけを変換し、
 * SDK の import（ワークスペースの名前）を公開名に直す。実装だけが使う import（エンジンなど）は型に残らない
 */
async function testingDeclarations(): Promise<string> {
  const source = await readFile(join(BUILDER_ROOT, "testing.ts"), "utf8");
  const { outputText, diagnostics } = ts.transpileDeclaration(source, {
    fileName: "testing.ts",
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true },
    reportDiagnostics: true,
  });
  if (diagnostics && diagnostics.length > 0) {
    const text = diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    throw new Error(`[builder build] testing.d.ts could not be generated:\n${text.join("\n")}`);
  }
  const rewritten = outputText.replaceAll(`"${SDK_WORKSPACE_NAME}"`, `"${SDK_PACKAGE_NAME}"`);
  const left = /from\s*["'](@engine\/[^"']+)["']/.exec(rewritten);
  if (left) throw new Error(`[builder build] testing.d.ts still imports ${left[1]}`);
  return rewritten;
}

export interface BuildBuilderResult {
  outDir: string;
  packageJson: Record<string, unknown>;
}

/** ビルダーを outDir（既定 packages/extension-builder/dist）にビルドする */
export async function buildBuilder(
  outDir: string = join(BUILDER_ROOT, "dist"),
): Promise<BuildBuilderResult> {
  const pkg = JSON.parse(
    await readFile(join(BUILDER_ROOT, "package.json"), "utf8"),
  ) as BuilderPackageJson;
  if (pkg.version !== BUILDER_VERSION) {
    throw new Error(
      `[builder build] package.json version ${pkg.version} differs from BUILDER_VERSION ${BUILDER_VERSION}`,
    );
  }

  await rm(outDir, { recursive: true, force: true });
  // vue はプラグイン（@vitejs/plugin-vue）が作者のプロジェクトの vue/compiler-sfc を使うので外に出す
  const external = [...RUNTIME_DEPENDENCIES, "vue", "vue/*", "@vitejs/*"];
  const result = await Bun.build({
    entrypoints: [join(BUILDER_ROOT, "cli.ts"), join(BUILDER_ROOT, "testing.ts")],
    outdir: outDir,
    target: "node",
    format: "esm",
    splitting: true,
    minify: false,
    external,
    naming: { entry: "[name].js", chunk: "chunks/[name]-[hash].js" },
  });
  if (!result.success) {
    throw new Error(`[builder build] bundling failed:\n${result.logs.map(String).join("\n")}`);
  }
  // ワークスペースのコードが残っていない（同梱できている）こと
  for (const file of await listFiles(outDir)) {
    if (!file.endsWith(".js")) continue;
    const code = await readFile(file, "utf8");
    const left = /(?:from\s*|import\s*\(\s*)["'](@engine\/[^"']+)["']/.exec(code);
    if (left) throw new Error(`[builder build] ${file} still imports ${left[1]}`);
  }

  // Bun.build はエントリの shebang を残す。Node で動かす
  const cli = join(outDir, "cli.js");
  const code = await readFile(cli, "utf8");
  await writeFile(cli, `#!/usr/bin/env node\n${code.replace(/^#!.*\n/, "")}`);

  await writeFile(join(outDir, "testing.d.ts"), await testingDeclarations());
  await buildPlayground(join(outDir, "playground-dist"));

  for (const { dir, manifest } of await listTemplates(TEMPLATES_ROOT)) {
    const out = join(outDir, "templates", manifest.id);
    for (const file of templateSourceFiles(manifest)) {
      await mkdir(dirname(join(out, file)), { recursive: true });
      await cp(join(dir, file), join(out, file));
    }
  }

  const dependencies = Object.fromEntries(
    RUNTIME_DEPENDENCIES.map((name) => {
      const range = pkg.dependencies[name];
      if (!range) throw new Error(`[builder build] ${name} is not in dependencies`);
      return [name, range];
    }),
  );
  const packageJson: Record<string, unknown> = {
    name: BUILDER_PACKAGE_NAME,
    version: BUILDER_VERSION,
    description: pkg.description,
    license: "MIT",
    type: "module",
    bin: { "uge-ext": "cli.js" },
    // テストの道具（作者のプロジェクトの vitest などから import する）
    exports: {
      "./testing": { types: "./testing.d.ts", default: "./testing.js" },
      "./package.json": "./package.json",
    },
    engines: { node: ">=20.19.0" },
    dependencies,
    // vue: 盤面（.vue）のコンパイルに作者の vue を使う。SDK: 作者のプロジェクトの型と、manifest に書く SDK の版
    peerDependencies: {
      vue: PROJECT_DEPENDENCY_RANGES.vue,
      [SDK_PACKAGE_NAME]: `~${SDK_VERSION}`,
    },
    repository: {
      type: "git",
      url: "git+https://github.com/takumi-mr/UniversalGameEngine.git",
      directory: "packages/extension-builder",
    },
    publishConfig: { registry: "https://npm.pkg.github.com" },
  };
  await writeFile(join(outDir, "package.json"), `${JSON.stringify(packageJson, null, 2)}\n`);
  await cp(join(BUILDER_ROOT, "README.npm.md"), join(outDir, "README.md"));
  await cp(join(BUILDER_ROOT, "CHANGELOG.md"), join(outDir, "CHANGELOG.md"));
  await cp(join(BUILDER_ROOT, "LICENSE"), join(outDir, "LICENSE"));
  return { outDir, packageJson };
}

if (import.meta.main) {
  try {
    const { outDir, packageJson } = await buildBuilder();
    console.log(`✅ ${packageJson.name}@${packageJson.version} → ${outDir}`);
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
