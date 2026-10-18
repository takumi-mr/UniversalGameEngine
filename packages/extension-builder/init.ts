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
export const BUILDER_VERSION = "0.1.18";

/** 作ったプロジェクトが使う依存の範囲（ホストが提供するものはホストに合わせる） */
export const PROJECT_DEPENDENCY_RANGES = {
  zod: "^4.6.5",
  vue: "^3.5.30",
  typescript: "~5.9.3",
  "vue-tsc": "^3.2.6",
  vitest: "^4.1.11",
  // 盤面の文言をホストの i18n で読む（ホストが渡す。型と手元の開発のために入れる）
  "vue-i18n": "^11.3.0",
} as const;

/**
 * 作るプロジェクトのルールのテスト（vitest）。テストの道具（@takumi-mr/uge-extension-builder/testing）で
 * サーバーと同じ経路を通して指す（雛形の rules.test.ts は workspace の bun:test 用なので入れない）
 */
export const PROJECT_RULES_TEST = `// ルールのテスト（vitest）。テストの道具 createTestMatch は、ビルダーが同梱しているエンジンでルールを動かし、
// サーバーと同じ経路（着席の確認 → actionSchema → isValidAction → 拒否の理由）で手を指す。
// 状態は凍結されるので、reduce が state を書き換えるとここで落ちる。
import { describe, expect, it } from "vitest";
import { createTestMatch } from "@takumi-mr/uge-extension-builder/testing";
import { NimRuleset } from "./rules";

const start = () => createTestMatch(NimRuleset, { players: ["alice", "bob"], options: { stones: 5 } });

describe("NimRuleset", () => {
  it("手番の人だけが取れる", () => {
    const match = start();
    const [first] = match.activePlayers;
    const other = first === "alice" ? "bob" : "alice";
    expect(match.tryAct(other, { type: "TAKE", count: 1 })).toMatchObject({
      ok: false,
      rejection: { code: "NOT_YOUR_TURN" },
    });
    match.act(first!, { type: "TAKE", count: 2 });
    expect(match.state.stones).toBe(3);
  });

  it("残りより多くは取れず、拒否の理由（explainInvalidAction）が返る", () => {
    const match = start();
    const [first] = match.activePlayers;
    match.act(first!, { type: "TAKE", count: 3 });
    const [next] = match.activePlayers;
    match.act(next!, { type: "TAKE", count: 1 });
    expect(match.tryAct(match.activePlayers[0]!, { type: "TAKE", count: 3 })).toMatchObject({
      ok: false,
      rejection: { scope: "game", code: "TOO_MANY", params: { stones: 1 } },
    });
  });

  it("最後まで遊べて、リプレイで同じ展開になる", () => {
    const match = start().playRandom();
    expect(match.finished).toBe(true);
    expect(match.result.winnerIds).toHaveLength(1);
    match.verifyReplay();
  });
});
`;

/**
 * 雛形のうち、作るプロジェクトに入れるファイル（雛形のテストは bun:test 前提なので入れず、vitest のテスト
 * PROJECT_RULES_TEST を作る。README は作り直す）
 */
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
  /** 表示名（ゲーム一覧に出る名前）。既定は type から作る（my_game → "My Game"） */
  title?: string;
  /**
   * 強化学習・外部ボット用の変換（tensorAdapter.ts）と効果音（sound.ts）を入れない。
   * 最初は要らないことが多いので、ルールと盤面だけで始めたいときに使う
   */
  minimal?: boolean;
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

/** my_game → MyGame（型名・識別子の頭に付ける） */
export const pascalOf = (type: string): string =>
  type
    .split("_")
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("");

/** my_game → "My Game"（表示名の既定） */
export const titleOf = (type: string): string =>
  type
    .split("_")
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");

/** --minimal のときに雛形から外すファイル */
const OPTIONAL_TEMPLATE_FILES: readonly string[] = ["tensorAdapter.ts", "sound.ts"];

export interface AdaptOptions {
  /** 表示名 */
  title?: string;
  /** tensorAdapter / sound の参照を外す */
  minimal?: boolean;
}

/**
 * 雛形のソースを作るプロジェクト用に書き換える: SDK の名前を公開名に、type・型名（Nim〜 → <Pascal>〜）・
 * CSS のクラス（nim-〜）・表示名を作るゲームのものにする。ルールの中身（石取り）は、書き換えて使う例として残す
 */
export function adaptTemplateSource(
  source: string,
  type: string,
  options: AdaptOptions = {},
): string {
  const pascal = pascalOf(type);
  const kebab = type.replaceAll("_", "-");
  const title = options.title ?? titleOf(type);
  let out = source
    .replaceAll(`"${SDK_WORKSPACE_NAME}`, `"${SDK_PACKAGE_NAME}`)
    .replaceAll(TEMPLATE_TYPE, type)
    // NimRuleset / NimState / NimAction / NimTensorAdapter → <Pascal>Ruleset など
    .replace(/\bNim(?=[A-Z])/g, pascal)
    .replace(/\bnim-/g, `${kebab}-`)
    // 表示名（ゲームの定義と、ロケールごとの文言）
    .replace(/^(\s*)name: "Nim",$/m, `$1name: ${JSON.stringify(title)},`)
    .replace(/^(\s*)name: "石取り（雛形）",$/m, `$1name: ${JSON.stringify(title)},`)
    .replace(/^(\s*)name: "Nim \(template\)",$/m, `$1name: ${JSON.stringify(title)},`);
  if (options.minimal) {
    out = out
      .replace(/^import \{ \w+TensorAdapter \} from "\.\/tensorAdapter";\n/m, "")
      .replace(
        /^\s*\/\/ 強化学習・外部ボットの対象にしないなら省略する\n\s*tensorAdapter: \w+,\n/m,
        "",
      )
      .replace(/^\s*sound: \(\) => import\("\.\/sound"\),\n/m, "");
  }
  return out;
}

const projectReadme = (name: string, type: string) => `# ${name}

Universal Game Engine のゲーム拡張機能（ゲーム \`${type}\`）。\`uge-ext init\` で作りました。

\`\`\`bash
npm install
npm run dev         # 開発サーバー: ブラウザで全員の席を切り替えて遊べる。保存するとビルドし直して同じ局面に戻る
npm test            # ルールのテスト（vitest。src/rules.test.ts。テストの道具 createTestMatch を使う）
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

  const adapt = { title: options.title, minimal: options.minimal };
  const files: Record<string, string> = {};
  for (const file of TEMPLATE_FILES) {
    if (options.minimal && OPTIONAL_TEMPLATE_FILES.includes(file)) continue;
    const source = await readFile(join(options.templateDir, file), "utf8");
    files[`src/${file}`] = adaptTemplateSource(source, type, adapt);
  }
  files["package.json"] = `${JSON.stringify(
    {
      name,
      version: "0.1.0",
      private: true,
      type: "module",
      main: "src/index.ts",
      scripts: {
        dev: "uge-ext dev .",
        test: "vitest run",
        build: "uge-ext build . --pack",
        check: "uge-ext check .",
        audit: "uge-ext audit .",
        analyze: "uge-ext analyze .",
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
        vitest: PROJECT_DEPENDENCY_RANGES.vitest,
        "vue-i18n": PROJECT_DEPENDENCY_RANGES["vue-i18n"],
      },
    },
    null,
    2,
  )}\n`;
  files["src/rules.test.ts"] = adaptTemplateSource(PROJECT_RULES_TEST, type, adapt);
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
