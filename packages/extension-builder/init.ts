// packages/extension-builder/init.ts
//
// uge-ext init: SDK の雛形（石取り。packages/sdk/templates/game-extension）から、リポジトリの外で拡張機能を作るプロジェクトを作る。
// 雛形の import（@engine/sdk/...）は公開名（@takumi-mr/uge-sdk/...）に、ゲームの type（nim_template）は指定のものに置き換える。
// 依存のバージョンの範囲はホスト（このリポジトリ）に合わせる（init.test.ts がワークスペースの package.json と照合する）。
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { SDK_PACKAGE_NAME, SDK_VERSION, SDK_WORKSPACE_NAME } from "@engine/sdk/extension/bundle";

/** ビルダーの公開名とバージョン（scripts/build.ts が package.json に書く。init.test.ts が package.json と照合する） */
export const BUILDER_PACKAGE_NAME = "@takumi-mr/uge-extension-builder";
export const BUILDER_VERSION = "0.1.5";

/** 作ったプロジェクトが使う依存の範囲（ホストが提供するものはホストに合わせる） */
export const PROJECT_DEPENDENCY_RANGES = {
  zod: "^4.6.5",
  vue: "^3.5.30",
  typescript: "~5.9.3",
  "vue-tsc": "^3.2.6",
} as const;

/** 雛形のうち、作るプロジェクトに入れるファイル（テストは bun:test 前提なので入れない。README は作り直す） */
export const TEMPLATE_FILES = [
  "index.ts",
  "rules.ts",
  "Board.vue",
  "sound.ts",
  "tensorAdapter.ts",
  "icon.svg",
];

/**
 * 画像の import（ui.icon / ui.background の `() => import("./icon.png")`）と、ファイルのまま出力させる
 * import（3D モデル・音源などの `import url from "./assets/x.glb?url&no-inline"`）の型。ビルド（Vite）では URL になる
 */
export const ASSET_MODULE_DECLARATIONS = [
  ...["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"].map((ext) => `*.${ext}`),
  "*?url&no-inline",
]
  .map(
    (pattern) => `declare module "${pattern}" {\n  const src: string;\n  export default src;\n}\n`,
  )
  .join("\n");

/** 雛形のゲームの type */
const TEMPLATE_TYPE = "nim_template";

const GAME_TYPE_PATTERN = /^[a-z][a-z0-9_]*$/;
const PACKAGE_NAME_PATTERN = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

export interface InitOptions {
  /** 作るディレクトリ（無いか空であること） */
  dir: string;
  /** 雛形のディレクトリ（TEMPLATE_FILES がある場所） */
  templateDir: string;
  /** package.json の name（= 拡張機能の id）。既定はディレクトリ名 */
  name?: string;
  /** ゲームの type（小文字スネークケース）。既定はディレクトリ名から作る */
  type?: string;
}

export interface InitResult {
  dir: string;
  name: string;
  type: string;
  files: string[];
}

export class InitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InitError";
  }
}

const toGameType = (name: string) =>
  name
    .replace(/^@[^/]+\//, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .replace(/_+$/, "") || "my_game";

async function isEmptyOrMissing(dir: string): Promise<boolean> {
  try {
    return (await readdir(dir)).length === 0;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw err;
  }
}

/** 雛形のソースを作るプロジェクト用に書き換える */
export function adaptTemplateSource(source: string, type: string): string {
  return source
    .replaceAll(`"${SDK_WORKSPACE_NAME}`, `"${SDK_PACKAGE_NAME}`)
    .replaceAll(TEMPLATE_TYPE, type);
}

const projectReadme = (name: string, type: string) => `# ${name}

Universal Game Engine のゲーム拡張機能（ゲーム \`${type}\`）。\`uge-ext init\` で作りました。

\`\`\`bash
npm install
npm run typecheck   # 型チェック（vue-tsc）
npm run check       # ビルドして、ホストがインストール時に行う適合性テストを手元で走らせる
npm run build       # dist/ と、管理画面からアップロードする .ugex を作る
\`\`\`

- ルールは \`src/rules.ts\`（\`GameRuleset\` と \`actionSchema\`）、盤面は \`src/Board.vue\`、エントリは \`src/index.ts\`。
- \`src/index.ts\` のトップレベルで Vue を import しないでください（サーバーも読みます。盤面は \`vueBoard(() => import(...))\`）。
- import できる SDK のエントリは ${SDK_PACKAGE_NAME} の README を見てください。
- ルールの状態・アクションの形を変えたら \`src/index.ts\` の \`version\`（ルールのバージョン）のメジャーを、
  拡張機能を更新するたびに \`package.json\` の \`version\` を上げます（同じか古い版はアップロードできません）。

\`${SDK_PACKAGE_NAME}\` と \`${BUILDER_PACKAGE_NAME}\` は GitHub Packages にあります。\`.npmrc\` の \`GITHUB_TOKEN\` 環境変数に
\`read:packages\` 権限のトークンを入れてからインストールしてください。
`;

/** 雛形から拡張機能のプロジェクトを作る */
export async function initExtension(options: InitOptions): Promise<InitResult> {
  const dir = resolve(options.dir);
  const name = options.name ?? basename(dir).toLowerCase();
  if (!PACKAGE_NAME_PATTERN.test(name)) {
    throw new InitError(`"${name}" is not a valid package name (use --name <name>)`);
  }
  const type = options.type ?? toGameType(name);
  if (!GAME_TYPE_PATTERN.test(type)) {
    throw new InitError(`"${type}" is not a valid game type (lower_snake_case, e.g. my_game)`);
  }
  if (!(await isEmptyOrMissing(dir))) {
    throw new InitError(`${dir} is not empty`);
  }

  const files: Record<string, string> = {};
  for (const file of TEMPLATE_FILES) {
    const source = await readFile(join(options.templateDir, file), "utf8");
    files[`src/${file}`] = adaptTemplateSource(source, type);
  }
  files["package.json"] = `${JSON.stringify(
    {
      name,
      version: "0.1.0",
      private: true,
      type: "module",
      main: "src/index.ts",
      scripts: {
        build: "uge-ext build . --pack",
        check: "uge-ext check .",
        typecheck: "vue-tsc --noEmit",
      },
      dependencies: {
        [SDK_PACKAGE_NAME]: `~${SDK_VERSION}`,
        zod: PROJECT_DEPENDENCY_RANGES.zod,
      },
      devDependencies: {
        [BUILDER_PACKAGE_NAME]: `~${BUILDER_VERSION}`,
        typescript: PROJECT_DEPENDENCY_RANGES.typescript,
        vue: PROJECT_DEPENDENCY_RANGES.vue,
        "vue-tsc": PROJECT_DEPENDENCY_RANGES["vue-tsc"],
      },
    },
    null,
    2,
  )}\n`;
  files["tsconfig.json"] = `${JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "bundler",
        lib: ["ESNext", "DOM"],
        strict: true,
        noEmit: true,
        verbatimModuleSyntax: true,
        skipLibCheck: true,
        types: [],
      },
      include: ["src/**/*.ts", "src/**/*.vue"],
    },
    null,
    2,
  )}\n`;
  files["src/assets.d.ts"] = ASSET_MODULE_DECLARATIONS;
  files[".npmrc"] =
    "@takumi-mr:registry=https://npm.pkg.github.com\n" +
    "//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}\n";
  files[".gitignore"] = "node_modules/\ndist/\n*.ugex\n";
  files["README.md"] = projectReadme(name, type);

  for (const [path, content] of Object.entries(files)) {
    const file = join(dir, path);
    await mkdir(join(file, ".."), { recursive: true });
    await writeFile(file, content);
  }
  return { dir, name, type, files: Object.keys(files).sort() };
}
