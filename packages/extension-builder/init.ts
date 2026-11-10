// packages/extension-builder/init.ts
//
// uge-ext init: SDK の雛形（packages/sdk/templates/<雛形>/）から、リポジトリの外で拡張機能を作るプロジェクトを作る。
// 雛形は複数あり（石取り・カードゲーム・盤上の駒など）、各ディレクトリの template.json（TemplateManifest）が
// id・置き換える名前・入れるファイルを持つ。雛形の import（@engine/sdk/...）は公開名（@takumi-mr/uge-sdk/...）に、
// ゲームの type・型名・CSS のクラス・表示名は指定のものに置き換える。
// 依存のバージョンの範囲はホスト（このリポジトリ）に合わせる（init.test.ts がワークスペースの package.json と照合する）。
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { SDK_PACKAGE_NAME, SDK_VERSION, SDK_WORKSPACE_NAME } from "@engine/sdk/extension/bundle";

/** ビルダーの公開名とバージョン（scripts/build.ts が package.json に書く。init.test.ts が package.json と照合する） */
export const BUILDER_PACKAGE_NAME = "@takumi-mr/uge-extension-builder";
export const BUILDER_VERSION = "0.2.2";
/** ビルダーのワークスペースの中の名前（雛形のテストが import する。作るプロジェクトでは公開名にする） */
export const BUILDER_WORKSPACE_NAME = "@engine/extension-builder";

/** 作ったプロジェクトが使う依存の範囲（ホストが提供するものはホストに合わせる） */
export const PROJECT_DEPENDENCY_RANGES = {
  zod: "^4.6.5",
  vue: "^3.5.30",
  typescript: "~5.9.3",
  "vue-tsc": "^3.2.6",
  vitest: "^4.1.11",
  // 盤面の文言（バンドルに入る。盤面は iframe の中で自分の vue-i18n を作り、ホストの文言の木を読む）
  "vue-i18n": "^11.3.0",
  // React で書く雛形（framework: "react"）。バンドルに入る
  react: "19.3.0",
  "react-dom": "19.3.0",
  "@types/react": "~19.3.0",
  "@types/react-dom": "~19.3.0",
} as const;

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

/** 雛形のディレクトリに置く、雛形の説明（TemplateManifest） */
export const TEMPLATE_MANIFEST = "template.json";

/** --template を省いたときの雛形 */
export const DEFAULT_TEMPLATE = "basic";

/** 雛形のうち、作るプロジェクトの src/ に入れるファイル */
export interface TemplateFile {
  /** 雛形のディレクトリからのパス（= src/ からのパス） */
  path: string;
  /** 何のファイルか（AGENTS.md のファイルの表に出す）。無ければ表に出さない */
  about?: string;
  /** --minimal のときは入れない（強化学習用の変換・効果音など） */
  optional?: boolean;
}

/** 雛形の説明（各雛形のディレクトリの template.json） */
export interface TemplateManifest {
  /** --template に渡す名前 */
  id: string;
  /** 題材（「石取り」など。AGENTS.md に出す） */
  label: string;
  /** どんなゲームに向くか（英語 1 行。uge-ext init --help の一覧に出す） */
  description: string;
  /** 盤面を書く UI フレームワーク（既定は vue。react なら作るプロジェクトの依存・tsconfig・説明を React 用にする） */
  framework?: "vue" | "react";
  /** 雛形のゲームの type（作るゲームの type に置き換える） */
  type: string;
  /** 型名の接頭辞（NimRuleset の Nim。作るゲームの PascalCase に置き換える） */
  prefix: string;
  /** CSS のクラスの接頭辞（nim-board の nim。作るゲームの kebab-case に置き換える） */
  cssPrefix: string;
  /** 表示名（`name: "…",` の行。作るゲームの表示名に置き換える） */
  titles: string[];
  files: TemplateFile[];
  /** この雛形で書き換えるときの注意（AGENTS.md の「この雛形について」に箇条書きで出す。Markdown） */
  notes?: string[];
}

/** 読み込んだ雛形 */
export interface Template {
  dir: string;
  manifest: TemplateManifest;
}

const GAME_TYPE_PATTERN = /^[a-z][a-z0-9_]*$/;
const PACKAGE_NAME_PATTERN = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

export interface InitOptions {
  /** 作るディレクトリ（無いか空であること） */
  dir: string;
  /** 雛形を並べたディレクトリ（その下の、template.json を持つディレクトリが 1 つずつの雛形） */
  templatesDir: string;
  /** 雛形の id（template.json の id）。既定は DEFAULT_TEMPLATE */
  template?: string;
  /** package.json の name（= 拡張機能の id）。既定はディレクトリ名 */
  name?: string;
  /** ゲームの type（小文字スネークケース）。既定はディレクトリ名から作る */
  type?: string;
  /** 表示名（ゲーム一覧に出る名前）。既定は type から作る（my_game → "My Game"） */
  title?: string;
  /**
   * 雛形の任意のファイル（強化学習・外部ボット用の変換 tensorAdapter.ts・効果音 sound.ts など）を入れない。
   * 最初は要らないことが多いので、ルールと盤面だけで始めたいときに使う
   */
  minimal?: boolean;
}

export interface InitResult {
  dir: string;
  name: string;
  type: string;
  template: string;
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

/** 雛形を並べたディレクトリから、全部の雛形を読む（既定の雛形を先頭に、あとは id 順） */
export async function listTemplates(templatesDir: string): Promise<Template[]> {
  const templates: Template[] = [];
  for (const entry of await readdir(templatesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(templatesDir, entry.name);
    let raw: string;
    try {
      raw = await readFile(join(dir, TEMPLATE_MANIFEST), "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw err;
    }
    templates.push({ dir, manifest: JSON.parse(raw) as TemplateManifest });
  }
  const rank = (t: Template) => (t.manifest.id === DEFAULT_TEMPLATE ? "" : t.manifest.id);
  return templates.sort((a, b) => rank(a).localeCompare(rank(b)));
}

/** 雛形を id で引く。無ければ、ある雛形を並べた InitError */
export async function readTemplate(templatesDir: string, id: string): Promise<Template> {
  const templates = await listTemplates(templatesDir);
  const found = templates.find((t) => t.manifest.id === id);
  if (!found) {
    const known = templates.map((t) => t.manifest.id).join(", ");
    throw new InitError(`Unknown template "${id}" (available: ${known})`);
  }
  return found;
}

/** 雛形のディレクトリのうち、公開版のビルダーに同梱するファイル（template.json と、入れるファイル） */
export const templateSourceFiles = (manifest: TemplateManifest): string[] => [
  TEMPLATE_MANIFEST,
  ...manifest.files.map((f) => f.path),
];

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

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface AdaptOptions {
  /** 表示名 */
  title?: string;
  /** tensorAdapter / sound の参照を外す */
  minimal?: boolean;
}

/**
 * 雛形のソースを作るプロジェクト用に書き換える: SDK の名前を公開名に、type・型名（Nim〜 → <Pascal>〜）・
 * CSS のクラス（nim-〜）・表示名を作るゲームのものにする。ルールの中身（石取りなど）は、書き換えて使う例として残す。
 * テスト（*.test.ts）はワークスペースでは bun:test とビルダーのワークスペース名で書いてあるので、vitest と公開名にする
 */
export function adaptTemplateSource(
  source: string,
  manifest: TemplateManifest,
  type: string,
  options: AdaptOptions = {},
): string {
  const pascal = pascalOf(type);
  const kebab = type.replaceAll("_", "-");
  const title = options.title ?? titleOf(type);
  let out = source
    .replaceAll(`"${SDK_WORKSPACE_NAME}`, `"${SDK_PACKAGE_NAME}`)
    .replaceAll(`"${BUILDER_WORKSPACE_NAME}/`, `"${BUILDER_PACKAGE_NAME}/`)
    .replaceAll('from "bun:test"', 'from "vitest"')
    .replaceAll(manifest.type, type)
    // NimRuleset / NimState / NimTensorAdapter → <Pascal>Ruleset など。createSlideRuleset の途中の接頭辞も
    .replace(new RegExp(`(?<![A-Z0-9_])${escapeRegExp(manifest.prefix)}(?=[A-Z])`, "g"), pascal)
    // 定数の接頭辞（SLIDE_STAGES → MY_GAME_STAGES）
    .replace(
      new RegExp(`\\b${escapeRegExp(manifest.prefix.toUpperCase())}_(?=[A-Z])`, "g"),
      `${type.toUpperCase()}_`,
    )
    .replace(new RegExp(`\\b${escapeRegExp(manifest.cssPrefix)}-`, "g"), `${kebab}-`);
  // 表示名（ゲームの定義と、ロケールごとの文言）
  for (const name of manifest.titles) {
    out = out.replace(
      new RegExp(`^(\\s*)name: ${escapeRegExp(JSON.stringify(name))},$`, "m"),
      (_match, indent: string) => `${indent}name: ${JSON.stringify(title)},`,
    );
  }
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

/** 盤面の書き方の違い（README・AGENTS.md に出す） */
const frameworkNotes = (framework: "vue" | "react") =>
  framework === "react"
    ? {
        typecheck: "tsc",
        board: "`src/Board.tsx`（React。`defineReactBoard` で包んで default export）",
        noTopLevel:
          '`src/index.ts` のトップレベルで React や `.tsx` を import しないでください（サーバーも読みます。盤面は `board: () => import("./Board")`）。',
        session: `\`${SDK_PACKAGE_NAME}/react\` の \`useGameSession\``,
        t: '`useBoardI18n().t("games.TYPE.…")`',
        forbidden:
          '`src/index.ts` やルールで React・`.tsx` を import する（サーバーも読む。サーバーには React が無い。盤面は `board: () => import("./Board")`）。',
      }
    : {
        typecheck: "vue-tsc",
        board: "`src/Board.vue`",
        noTopLevel:
          "`src/index.ts` のトップレベルで Vue を import しないでください（サーバーも読みます。盤面は `vueBoard(() => import(...))`）。",
        session: `\`${SDK_PACKAGE_NAME}/vue\` の \`useGameSession\``,
        t: '`t("games.TYPE.…")`',
        forbidden:
          '`src/index.ts` のトップレベルで Vue や `.vue` を import する（サーバーも読む。盤面は `vueBoard(() => import("./Board.vue"))`）。',
      };

const projectReadme = (name: string, type: string, framework: "vue" | "react") => `# ${name}

Universal Game Engine のゲーム拡張機能（ゲーム \`${type}\`）。\`uge-ext init\` で作りました。

\`\`\`bash
npm install
npm run dev         # 開発サーバー: ブラウザで全員の席を切り替えて遊べる。保存するとビルドし直して同じ局面に戻る
npm test            # ルールのテスト（vitest。src/rules.test.ts。テストの道具 createTestMatch を使う）
npm run typecheck   # 型チェック（${frameworkNotes(framework).typecheck}）
npm run check       # ビルドして、ホストがインストール時に行う適合性テストを手元で走らせる
npm run build       # dist/ と、管理画面からアップロードする .ugex を作る
\`\`\`

- ルールは \`src/rules.ts\`（\`GameRuleset\` と \`actionSchema\`）、盤面は ${frameworkNotes(framework).board}、エントリは \`src/index.ts\`。
- ${frameworkNotes(framework).noTopLevel}
- import できる SDK のエントリは ${SDK_PACKAGE_NAME} の README を見てください。
- ルールの状態・アクションの形を変えたら \`src/index.ts\` の \`version\`（ルールのバージョン）のメジャーを、
  拡張機能を更新するたびに \`package.json\` の \`version\` を上げます（同じか古い版はアップロードできません）。

\`${SDK_PACKAGE_NAME}\` と \`${BUILDER_PACKAGE_NAME}\` は GitHub Packages にあります。\`.npmrc\` の \`GITHUB_TOKEN\` 環境変数に
\`read:packages\` 権限のトークンを入れてからインストールしてください。
`;

/**
 * コーディングエージェント（Claude Code・Codex・Cursor など）向けの作業ガイド。人間のプロンプトを「〇〇を作って」だけで済ませるため。
 * 知識は書き写さず、インストールした版の README（node_modules）を指す（版が上がってもずれない）。ここに書くのは、
 * どこを読むか・完成の基準・はまりやすい所・README に書きにくい画面の質の基準だけ
 */
const projectAgentsGuide = (
  manifest: TemplateManifest,
  type: string,
  files: TemplateFile[],
) => `# AGENTS.md

このプロジェクトは Universal Game Engine のゲーム拡張機能（ゲーム \`${type}\`）です。\`uge-ext init\` の雛形（${manifest.label}。\`--template ${manifest.id}\`）から始まっています。
ゲームを作るときは、雛形のルール・盤面・文言を作るゲームのものに書き換えます（ファイルの分け方はそのまま使ってください）。

## 最初に読むもの

API の説明はここに書き写していません。インストールした版の README と型を正としてください。

- \`node_modules/${SDK_PACKAGE_NAME}/README.md\`: ルール（\`GameRuleset\`・\`Secret\`・\`createOptions\`・\`defineFlowRuleset\`）と画面（\`useGameSession\`・文言・ヘルプ）
- \`node_modules/${BUILDER_PACKAGE_NAME}/README.md\`: コマンド・テストの道具 \`createTestMatch\`・決まりごと
- 型（\`node_modules/${SDK_PACKAGE_NAME}/*.d.ts\`）と、両方の \`CHANGELOG.md\`
- 雛形のコード（\`src/\`）のコメント。どこに何を書くかの例になっています

## ファイル

| ファイル | 中身 |
| --- | --- |
${files
  .filter((f) => f.about)
  .map((f) => `| \`src/${f.path}\` | ${f.about} |`)
  .join("\n")}
${
  manifest.notes?.length
    ? `
## この雛形について

${manifest.notes.map((note) => `- ${note}`).join("\n")}
`
    : ""
}
## 完成の基準

次がすべて通るまで終わりにしないでください。どれかを無効にしたり、テストを消したりして通さないでください。

\`\`\`bash
npm test            # ルールのテスト
npm run typecheck   # 型チェック
npm run check       # ホストがインストール時に行う適合性テスト（ヘルプの文言のそろいも見る）
npm run audit       # ソースの決まりの検査（外への通信・ストレージ・eval など）
npm run build       # バンドルと .ugex を作る
\`\`\`

- ルールのテストには、勝ち・負け・（あるなら）引き分け・不正な手の拒否と、\`playRandom()\` → \`verifyReplay()\` を入れる。
- 画面は \`npm run dev\`（http://127.0.0.1:5170）で全員の席を切り替えて、最初から終局まで遊んで確かめる。ブラウザを操作できないなら、確かめていないことを報告に書く。
- \`npm run analyze\` で、ランダム同士の対局が終わるか・先手と後手の勝率に極端な偏りが無いかを見る（任意）。

## ルールを書くときの決まり

- \`reduce\` は純粋関数。受け取った \`state\` を書き換えず、新しい状態を返す（テストとホストは状態を凍結して渡す）。
- 乱数は \`requireRng(rng)\` で受け取った RNG だけを使う。\`Math.random\`・\`Date.now\` に頼らない（リプレイが再現できなくなる）。
- **\`Secret\` で包んでいない項目は、観戦者を含む全員に見える**。手札・山札・伏せた選択などは \`createSecret\` で包む。
  アクション自体に隠すべき内容がある（同時に伏せて選ぶなど）なら \`maskAction\` も書く。
- \`actionSchema\` に全部の手を書く。\`getLegalActions\` が返す手はすべてスキーマを通ること（\`check\` が確かめる）。
- 手番のプレイヤーには必ず合法手がある状態を返す（パスはルールの中で処理する）。
- \`checkWinCondition\` は状態だけから判定する（\`status\` を見ない）。
- 状態・アクションの形を変えたら \`src/index.ts\` の \`version\` のメジャーを上げる。アップロードし直すときは \`package.json\` の \`version\` も上げる。

## 画面を書くときの決まり

- ルールの判定（手番か・その手が指せるか）を画面に書かない。${frameworkNotes(manifest.framework ?? "vue").session} の \`isMyTurn\` / \`can\` / \`legalActions\` / \`send\` を使う。
- 文言は \`src/index.ts\` の \`messages\`（ja と en の両方）に書き、画面では ${frameworkNotes(manifest.framework ?? "vue").t.replace("TYPE", type)} で読む。章や用語を足したら両方の言語にそろえる。
- 次が一目で分かること: 誰の手番か・自分がどの席か・今できる操作・直前に何が起きたか・終局と勝者。観戦者（席の無い人）でも壊れずに表示されること。
- スマートフォンの幅でも盤面がはみ出さず、操作できること。

## してはいけないこと

- ${frameworkNotes(manifest.framework ?? "vue").forbidden}
- ルールで Node の組み込み（\`node:fs\` など）・\`fetch\`・タイマーを使う（ルールはサンドボックスで動くので、\`build\` が失敗する）。
- \`eval\` / \`new Function\`、\`fetch\` / \`localStorage\` などを使う（ホストの CSP で動かないか、\`audit\` で落ちる。どうしても要る所は理由つきの \`// uge-audit-allow <rule>: <理由>\`）。
- \`${SDK_PACKAGE_NAME}\` の公開エントリ以外（内部のパス）を import する。\`node_modules\` を書き換える。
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

  const template = await readTemplate(options.templatesDir, options.template ?? DEFAULT_TEMPLATE);
  const { manifest } = template;
  const adapt = { title: options.title, minimal: options.minimal };
  const included = manifest.files.filter((f) => !(options.minimal && f.optional));
  const framework = manifest.framework ?? "vue";
  const files: Record<string, string> = {};
  for (const file of included) {
    const source = await readFile(join(template.dir, file.path), "utf8");
    files[`src/${file.path}`] = adaptTemplateSource(source, manifest, type, adapt);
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
        typecheck: framework === "react" ? "tsc --noEmit" : "vue-tsc --noEmit",
      },
      dependencies: {
        [SDK_PACKAGE_NAME]: `~${SDK_VERSION}`,
        zod: PROJECT_DEPENDENCY_RANGES.zod,
      },
      devDependencies: {
        [BUILDER_PACKAGE_NAME]: `~${BUILDER_VERSION}`,
        typescript: PROJECT_DEPENDENCY_RANGES.typescript,
        vitest: PROJECT_DEPENDENCY_RANGES.vitest,
        // 盤面の UI フレームワーク（ブラウザ向けのバンドルに入る。盤面はホストの iframe の中で動く）
        ...(framework === "react"
          ? {
              react: PROJECT_DEPENDENCY_RANGES.react,
              "react-dom": PROJECT_DEPENDENCY_RANGES["react-dom"],
              "@types/react": PROJECT_DEPENDENCY_RANGES["@types/react"],
              "@types/react-dom": PROJECT_DEPENDENCY_RANGES["@types/react-dom"],
            }
          : {
              vue: PROJECT_DEPENDENCY_RANGES.vue,
              "vue-tsc": PROJECT_DEPENDENCY_RANGES["vue-tsc"],
              "vue-i18n": PROJECT_DEPENDENCY_RANGES["vue-i18n"],
            }),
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
        ...(framework === "react" ? { jsx: "react-jsx" } : {}),
      },
      include:
        framework === "react" ? ["src/**/*.ts", "src/**/*.tsx"] : ["src/**/*.ts", "src/**/*.vue"],
    },
    null,
    2,
  )}\n`;
  files["src/assets.d.ts"] = ASSET_MODULE_DECLARATIONS;
  files[".npmrc"] =
    "@takumi-mr:registry=https://npm.pkg.github.com\n" +
    "//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}\n";
  files[".gitignore"] = "node_modules/\ndist/\n*.ugex\n";
  files["README.md"] = projectReadme(name, type, framework);
  files["AGENTS.md"] = projectAgentsGuide(manifest, type, included);
  // Claude Code は CLAUDE.md を読むので、AGENTS.md を取り込むだけのものを置く
  files["CLAUDE.md"] = "@AGENTS.md\n";

  for (const [path, content] of Object.entries(files)) {
    const file = join(dir, path);
    await mkdir(join(file, ".."), { recursive: true });
    await writeFile(file, content);
  }
  return { dir, name, type, template: manifest.id, files: Object.keys(files).sort() };
}
