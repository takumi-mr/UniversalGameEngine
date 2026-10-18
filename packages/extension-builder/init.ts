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
export const BUILDER_VERSION = "0.1.21";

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

/**
 * コーディングエージェント（Claude Code・Codex・Cursor など）向けの作業ガイド。人間のプロンプトを「〇〇を作って」だけで済ませるため。
 * 知識は書き写さず、インストールした版の README（node_modules）を指す（版が上がってもずれない）。ここに書くのは、
 * どこを読むか・完成の基準・はまりやすい所・README に書きにくい画面の質の基準だけ
 */
const projectAgentsGuide = (type: string, minimal: boolean) => `# AGENTS.md

このプロジェクトは Universal Game Engine のゲーム拡張機能（ゲーム \`${type}\`）です。\`uge-ext init\` の雛形（石取り）から始まっています。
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
| \`src/rules.ts\` | ルール（\`GameRuleset\`）と、クライアントからの手を検証する \`actionSchema\`（zod） |
| \`src/rules.test.ts\` | ルールのテスト（vitest + \`createTestMatch\`） |
| \`src/Board.vue\` | 盤面 |
| \`src/index.ts\` | ゲームの定義（\`defineGameExtension\`）。人数・部屋の設定・文言（ja / en）・ヘルプ |${
  minimal
    ? ""
    : `
| \`src/sound.ts\` | 効果音（任意） |
| \`src/tensorAdapter.ts\` | 強化学習・外部ボット用の変換（任意。要らなければ消して \`index.ts\` から外す） |`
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

- ルールの判定（手番か・その手が指せるか）を画面に書かない。\`useGameSession\` の \`isMyTurn\` / \`can\` / \`legalActions\` / \`send\` を使う。
- 文言は \`src/index.ts\` の \`messages\`（ja と en の両方）に書き、画面では \`t("games.${type}.…")\` で読む。章や用語を足したら両方の言語にそろえる。
- 次が一目で分かること: 誰の手番か・自分がどの席か・今できる操作・直前に何が起きたか・終局と勝者。観戦者（席の無い人）でも壊れずに表示されること。
- スマートフォンの幅でも盤面がはみ出さず、操作できること。

## してはいけないこと

- \`src/index.ts\` のトップレベルで Vue や \`.vue\` を import する（サーバーも読む。盤面は \`vueBoard(() => import("./Board.vue"))\`）。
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
  files["AGENTS.md"] = projectAgentsGuide(type, options.minimal ?? false);
  // Claude Code は CLAUDE.md を読むので、AGENTS.md を取り込むだけのものを置く
  files["CLAUDE.md"] = "@AGENTS.md\n";

  for (const [path, content] of Object.entries(files)) {
    const file = join(dir, path);
    await mkdir(join(file, ".."), { recursive: true });
    await writeFile(file, content);
  }
  return { dir, name, type, files: Object.keys(files).sort() };
}
