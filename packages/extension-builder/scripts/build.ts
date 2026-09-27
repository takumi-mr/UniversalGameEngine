// packages/extension-builder/scripts/build.ts
//
// ビルダーを公開用のパッケージ（@takumi-mr/uge-extension-builder、GitHub Packages）にする:
// bun run builder:build → packages/extension-builder/dist/
//
// 1. cli.ts を Node 向けの ESM にまとめる（Bun.build）。ワークスペースのコード（SDK・エンジン・適合性テスト）は同梱し、
//    外部のライブラリ（vite など）は依存として残す。作者のプロジェクトにはエンジンを入れずに uge-ext check が動く
// 2. 雛形（packages/sdk/templates/game-extension の init で使うファイル）を template/ にコピーする
// 3. dist/package.json（bin: uge-ext）、README.md（README.npm.md）、LICENSE を置く
//
// 公開は dist/ で `npm publish` する（手順は README.md の「公開」）。
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SDK_PACKAGE_NAME, SDK_VERSION } from "@engine/sdk/extension/bundle";
import {
  BUILDER_PACKAGE_NAME,
  BUILDER_VERSION,
  PROJECT_DEPENDENCY_RANGES,
  TEMPLATE_FILES,
} from "@engine/extension-builder/init";

const BUILDER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATE_ROOT = resolve(BUILDER_ROOT, "../sdk/templates/game-extension");

/** 同梱せずに依存として残すもの（公開用の package.json の dependencies / peerDependencies になる） */
const RUNTIME_DEPENDENCIES = ["vite", "@vitejs/plugin-vue", "es-module-lexer", "fflate", "zod"];

interface BuilderPackageJson {
  version: string;
  description: string;
  dependencies: Record<string, string>;
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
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
    entrypoints: [join(BUILDER_ROOT, "cli.ts")],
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

  await mkdir(join(outDir, "template"), { recursive: true });
  for (const file of TEMPLATE_FILES) {
    await cp(join(TEMPLATE_ROOT, file), join(outDir, "template", file));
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
    bin: { "uge-ext": "./cli.js" },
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
