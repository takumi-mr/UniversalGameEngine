// uge-ext init: 雛形から、リポジトリの外で拡張機能を作るプロジェクトを作る
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { SDK_PACKAGE_NAME, SDK_VERSION } from "@engine/sdk/extension/bundle";
import {
  BUILDER_PACKAGE_NAME,
  BUILDER_VERSION,
  DEFAULT_TEMPLATE,
  InitError,
  PROJECT_DEPENDENCY_RANGES,
  TEMPLATE_MANIFEST,
  initExtension,
  listTemplates,
  pascalOf,
  type Template,
} from "@engine/extension-builder/init";

const REPO = join(import.meta.dir, "..", "..");
const TEMPLATES = join(REPO, "packages", "sdk", "templates");

interface PackageJson {
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}
const readPackageJson = async (path: string) =>
  JSON.parse(await readFile(join(REPO, path), "utf8")) as PackageJson;

let tmp: string;
let templates: Template[];
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "uge-init-"));
  templates = await listTemplates(TEMPLATES);
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("initExtension", () => {
  it("雛形を src/ に置き、SDK の import を公開名に、type を指定のものに置き換える", async () => {
    const dir = join(tmp, "dice-game");
    const result = await initExtension({ dir, templatesDir: TEMPLATES, type: "dice_game" });
    expect(result).toMatchObject({ name: "dice-game", template: DEFAULT_TEMPLATE });
    const basic = templates.find((t) => t.manifest.id === DEFAULT_TEMPLATE)!.manifest;
    expect(result.files).toEqual(
      expect.arrayContaining([
        "package.json",
        "tsconfig.json",
        ".npmrc",
        ".gitignore",
        "README.md",
        ...basic.files.map((f) => `src/${f.path}`),
      ]),
    );
    for (const file of basic.files) {
      const source = await readFile(join(dir, "src", file.path), "utf8");
      expect(source).not.toContain('"@engine/');
      expect(source).not.toContain("nim_template");
    }
    const index = await readFile(join(dir, "src", "index.ts"), "utf8");
    expect(index).toContain(`from "${SDK_PACKAGE_NAME}/ui/GameUI"`);
    expect(index).toContain('type: "dice_game"');

    const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as unknown;
    expect(pkg).toMatchObject({
      name: "dice-game",
      main: "src/index.ts",
      dependencies: { [SDK_PACKAGE_NAME]: `~${SDK_VERSION}` },
      devDependencies: {
        [BUILDER_PACKAGE_NAME]: `~${BUILDER_VERSION}`,
        vitest: PROJECT_DEPENDENCY_RANGES.vitest,
      },
      scripts: {
        dev: "uge-ext dev .",
        test: "vitest run",
        build: "uge-ext build . --pack",
        check: "uge-ext check .",
        analyze: "uge-ext analyze .",
      },
    });
    // ルールのテストはテストの道具（公開版のビルダーの testing エントリ）を使う
    const test = await readFile(join(dir, "src", "rules.test.ts"), "utf8");
    expect(test).toContain(`from "${BUILDER_PACKAGE_NAME}/testing"`);
    expect(test).toContain('from "vitest"');
    // 雛形の画像の import（ui.icon）が型チェックを通るように、画像モジュールの型を置く
    const assetTypes = await readFile(join(dir, "src", "assets.d.ts"), "utf8");
    expect(assetTypes).toContain('declare module "*.svg"');
    // 3D モデル・音源などをファイルのまま出力させる import（`?url&no-inline`）の型も置く
    expect(assetTypes).toContain('declare module "*?url&no-inline"');
    // トークンそのものは書かない（環境変数から読む）
    expect(await readFile(join(dir, ".npmrc"), "utf8")).toContain("_authToken=${GITHUB_TOKEN}");
  });

  it("型名・CSS のクラス・表示名を作るゲームのものにする（ルールの中身は例として残す）", async () => {
    const dir = join(tmp, "vault");
    await initExtension({ dir, templatesDir: TEMPLATES, type: "vault_duel" });
    const index = await readFile(join(dir, "src", "index.ts"), "utf8");
    const rules = await readFile(join(dir, "src", "rules.ts"), "utf8");
    const board = await readFile(join(dir, "src", "Board.vue"), "utf8");
    const test = await readFile(join(dir, "src", "rules.test.ts"), "utf8");
    expect(index).toContain('name: "Vault Duel"');
    expect(index).not.toContain("石取り（雛形）");
    expect(index).not.toContain("Nim (template)");
    expect(rules).toContain("export const VaultDuelRuleset");
    expect(board).toContain('class="vault-duel-board"');
    expect(test).toContain("import { VaultDuelRuleset }");
    for (const source of [index, rules, board, test]) expect(source).not.toMatch(/\bNim[A-Z]/);
    // 強化学習用の変換と効果音は既定では入る
    expect(index).toContain("tensorAdapter: VaultDuelTensorAdapter");
    expect(index).toContain('sound: () => import("./sound")');

    const titled = join(tmp, "titled");
    await initExtension({
      dir: titled,
      templatesDir: TEMPLATES,
      type: "vault_duel",
      title: "金庫破り",
    });
    expect(await readFile(join(titled, "src", "index.ts"), "utf8")).toContain('name: "金庫破り"');
  });

  it("--minimal は強化学習用の変換と効果音を入れない", async () => {
    const dir = join(tmp, "minimal");
    const result = await initExtension({
      dir,
      templatesDir: TEMPLATES,
      type: "lean",
      minimal: true,
    });
    expect(result.files).not.toContain("src/tensorAdapter.ts");
    expect(result.files).not.toContain("src/sound.ts");
    const index = await readFile(join(dir, "src", "index.ts"), "utf8");
    expect(index).not.toContain("tensorAdapter");
    expect(index).not.toContain('import("./sound")');
    expect(index).toContain("ruleset: LeanRuleset");
  });

  it("コーディングエージェント向けの AGENTS.md と、それを取り込む CLAUDE.md を置く", async () => {
    for (const minimal of [false, true]) {
      const dir = join(tmp, `agents-${minimal}`);
      const result = await initExtension({
        dir,
        templatesDir: TEMPLATES,
        type: "card_duel",
        minimal,
      });
      expect(result.files).toEqual(expect.arrayContaining(["AGENTS.md", "CLAUDE.md"]));
      expect(await readFile(join(dir, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
      const guide = await readFile(join(dir, "AGENTS.md"), "utf8");
      // 知識は書き写さず、インストールした版の README を指す
      expect(guide).toContain(`node_modules/${SDK_PACKAGE_NAME}/README.md`);
      expect(guide).toContain(`node_modules/${BUILDER_PACKAGE_NAME}/README.md`);
      expect(guide).toContain('t("games.card_duel.');
      // 書いてある npm スクリプトとファイルは、作ったプロジェクトに実在する（雛形を変えたときにずれない）
      const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as {
        scripts: Record<string, string>;
      };
      for (const [, script] of guide.matchAll(/npm (?:run )?(\w+)/g)) {
        expect(script === "test" || script in pkg.scripts).toBe(true);
      }
      for (const [, file] of guide.matchAll(/`(src\/[\w.]+)`/g)) {
        expect(result.files).toContain(file!);
      }
    }
  });

  it("--name を使い、type を省略したら name から作る", async () => {
    const result = await initExtension({
      dir: join(tmp, "x"),
      templatesDir: TEMPLATES,
      name: "@me/ext-card-battle",
    });
    expect(result).toMatchObject({ name: "@me/ext-card-battle", type: "ext_card_battle" });
  });

  it("空でないディレクトリ・不正な type / name は断る", async () => {
    const dir = join(tmp, "not-empty");
    await initExtension({ dir, templatesDir: TEMPLATES });
    await expect(initExtension({ dir, templatesDir: TEMPLATES })).rejects.toBeInstanceOf(InitError);
    await expect(
      initExtension({ dir: join(tmp, "t"), templatesDir: TEMPLATES, type: "Bad-Type" }),
    ).rejects.toThrow("not a valid game type");
    await expect(
      initExtension({ dir: join(tmp, "n"), templatesDir: TEMPLATES, name: "Bad Name" }),
    ).rejects.toThrow("not a valid package name");
  });
});

describe("雛形（--template）", () => {
  // 雛形のディレクトリに置いてよい、src/ に入れないファイル
  const NOT_COPIED = ["package.json", "README.md", TEMPLATE_MANIFEST];

  it("雛形は 1 つ以上あり、既定の雛形が先頭", () => {
    expect(templates.map((t) => t.manifest.id)).toEqual(
      expect.arrayContaining([
        DEFAULT_TEMPLATE,
        "cards",
        "board",
        "simultaneous",
        "puzzle",
        "canvas",
        "react",
      ]),
    );
    expect(templates[0]!.manifest.id).toBe(DEFAULT_TEMPLATE);
    expect(new Set(templates.map((t) => t.manifest.id)).size).toBe(templates.length);
  });

  it("template.json のファイルは雛形のディレクトリのファイルとちょうど同じで、必須のファイルがある", async () => {
    for (const { dir, manifest } of templates) {
      const listed = manifest.files.map((f) => f.path).sort();
      // サブディレクトリ（puzzles/ など）の中も数える。区切りは / にそろえる
      const entries = await readdir(dir, { recursive: true, withFileTypes: true });
      const present = entries
        .filter((e) => e.isFile())
        .map((e) => relative(dir, join(e.parentPath, e.name)).replaceAll("\\", "/"))
        .filter((f) => !NOT_COPIED.includes(f))
        .sort();
      expect({ id: manifest.id, files: listed }).toEqual({ id: manifest.id, files: present });
      for (const required of ["index.ts", "rules.ts", "rules.test.ts"]) {
        expect(listed).toContain(required);
      }
      // 盤面は Vue（Board.vue）か、React（Board.tsx）か、フレームワークを使わない board.ts
      expect(listed.some((f) => ["Board.vue", "Board.tsx", "board.ts"].includes(f))).toBe(true);
      expect(listed.includes("Board.tsx")).toBe(manifest.framework === "react");
      // 置き換える表示名・type は、雛形の index.ts に実在する（ずれると置き換わらずに残る）
      const index = await readFile(join(dir, "index.ts"), "utf8");
      expect(index).toContain(`type: "${manifest.type}"`);
      for (const title of manifest.titles)
        expect(index).toContain(`name: ${JSON.stringify(title)},`);
    }
  });

  it("どの雛形も、名前・import・テストを作るプロジェクトのものに置き換える", async () => {
    for (const { manifest } of templates) {
      const dir = join(tmp, `each-${manifest.id}`);
      const result = await initExtension({
        dir,
        templatesDir: TEMPLATES,
        template: manifest.id,
        type: "my_game",
        title: "My Title",
      });
      expect(result.template).toBe(manifest.id);
      for (const file of manifest.files) {
        const source = await readFile(join(dir, "src", file.path), "utf8");
        const where = `${manifest.id}/${file.path}`;
        expect({ where, engine: source.includes('"@engine/') }).toEqual({ where, engine: false });
        expect({ where, type: source.includes(manifest.type) }).toEqual({ where, type: false });
        expect({ where, bun: source.includes("bun:test") }).toEqual({ where, bun: false });
        // 型名・関数名（createSlideRuleset の途中も）・定数（SLIDE_STAGES）の接頭辞が残っていない
        const leftover = new RegExp(
          `(?<![A-Z0-9_])${manifest.prefix}[A-Z]|\\b${manifest.prefix.toUpperCase()}_[A-Z]`,
        );
        expect({ where, prefix: leftover.test(source) }).toEqual({
          where,
          prefix: false,
        });
        expect({ where, css: source.includes(`${manifest.cssPrefix}-`) }).toEqual({
          where,
          css: false,
        });
        if (file.path.endsWith(".test.ts")) {
          expect(source).toContain('from "vitest"');
        }
      }
      const index = await readFile(join(dir, "src", "index.ts"), "utf8");
      expect(index).toContain('type: "my_game"');
      expect(index).toContain(`export default`);
      expect(index.match(/name: "My Title",/g)).toHaveLength(manifest.titles.length);
      expect(await readFile(join(dir, "src", "rules.ts"), "utf8")).toContain(
        `${pascalOf("my_game")}Ruleset`,
      );
      // ルールのテストはテストの道具（公開版のビルダーの testing エントリ）を使う
      expect(await readFile(join(dir, "src", "rules.test.ts"), "utf8")).toContain(
        `from "${BUILDER_PACKAGE_NAME}/testing"`,
      );
      const guide = await readFile(join(dir, "AGENTS.md"), "utf8");
      expect(guide).toContain(`--template ${manifest.id}`);
      for (const note of manifest.notes ?? []) expect(guide).toContain(note);
    }
  });

  it("--minimal は、どの雛形でも任意のファイルとその参照を外す", async () => {
    for (const { manifest } of templates) {
      const dir = join(tmp, `minimal-${manifest.id}`);
      const result = await initExtension({
        dir,
        templatesDir: TEMPLATES,
        template: manifest.id,
        type: "lean",
        minimal: true,
      });
      for (const file of manifest.files.filter((f) => f.optional)) {
        expect(result.files).not.toContain(`src/${file.path}`);
      }
      const index = await readFile(join(dir, "src", "index.ts"), "utf8");
      expect(index).not.toContain("tensorAdapter");
      expect(index).not.toContain('import("./sound")');
      // ルールはそのままか、ステージ集から作る（パズル）
      expect(index).toMatch(/ruleset: (LeanRuleset|createLeanRuleset\()/);
    }
  });

  it("知らない雛形は、ある雛形を並べて断る", async () => {
    const error = await initExtension({
      dir: join(tmp, "unknown"),
      templatesDir: TEMPLATES,
      template: "chess960",
    }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(InitError);
    expect((error as Error).message).toContain("chess960");
    expect((error as Error).message).toContain(DEFAULT_TEMPLATE);
  });
});

describe("バージョン・依存の範囲はワークスペースと一致する", () => {
  it("BUILDER_VERSION はビルダーの package.json の version", async () => {
    expect((await readPackageJson("packages/extension-builder/package.json")).version).toBe(
      BUILDER_VERSION,
    );
  });

  it("作るプロジェクトの vue / zod / typescript / vue-tsc / vitest はホストと同じ範囲", async () => {
    const frontend = await readPackageJson("apps/frontend/package.json");
    const sdk = await readPackageJson("packages/sdk/package.json");
    const root = await readPackageJson("package.json");
    expect(frontend.dependencies!.vue!).toBe(PROJECT_DEPENDENCY_RANGES.vue);
    expect(frontend.devDependencies!.typescript!).toBe(PROJECT_DEPENDENCY_RANGES.typescript);
    expect(sdk.devDependencies!.zod!).toBe(PROJECT_DEPENDENCY_RANGES.zod);
    expect(root.devDependencies!["vue-tsc"]!).toBe(PROJECT_DEPENDENCY_RANGES["vue-tsc"]);
    expect(frontend.devDependencies!.vitest!).toBe(PROJECT_DEPENDENCY_RANGES.vitest);
    expect(frontend.dependencies!["vue-i18n"]!).toBe(PROJECT_DEPENDENCY_RANGES["vue-i18n"]);
    expect(frontend.dependencies!.react!).toBe(PROJECT_DEPENDENCY_RANGES.react);
    expect(frontend.dependencies!["react-dom"]!).toBe(PROJECT_DEPENDENCY_RANGES["react-dom"]);
    expect(root.devDependencies!["@types/react"]!).toBe(PROJECT_DEPENDENCY_RANGES["@types/react"]);
    expect(root.devDependencies!["@types/react-dom"]!).toBe(
      PROJECT_DEPENDENCY_RANGES["@types/react-dom"],
    );
    // 雛形と SDK の peer も同じ範囲（作者に示す版とホストが渡す版をそろえる）
    expect(sdk.peerDependencies!["vue-i18n"]).toBe(PROJECT_DEPENDENCY_RANGES["vue-i18n"]);
  });
});

describe("React の雛形（--template react）", () => {
  it("React の依存・JSX の tsconfig・tsc の型チェックで作り、Vue は入れない。説明も React の書き方にする", async () => {
    const dir = join(tmp, "react-project");
    await initExtension({ dir, templatesDir: TEMPLATES, template: "react", type: "my_board" });
    const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    expect(pkg.devDependencies).toMatchObject({
      react: PROJECT_DEPENDENCY_RANGES.react,
      "react-dom": PROJECT_DEPENDENCY_RANGES["react-dom"],
      "@types/react": PROJECT_DEPENDENCY_RANGES["@types/react"],
    });
    expect(pkg.devDependencies.vue).toBeUndefined();
    expect(pkg.devDependencies["vue-tsc"]).toBeUndefined();
    expect(pkg.scripts.typecheck).toBe("tsc --noEmit");
    const tsconfig = JSON.parse(await readFile(join(dir, "tsconfig.json"), "utf8"));
    expect(tsconfig.compilerOptions.jsx).toBe("react-jsx");
    expect(tsconfig.include).toContain("src/**/*.tsx");

    const board = await readFile(join(dir, "src", "Board.tsx"), "utf8");
    expect(board).toContain('from "@takumi-mr/uge-sdk/react"');
    expect(board).toContain('t("games.my_board.board.your_turn")');
    expect(board).toContain("my-board-board");
    const readme = await readFile(join(dir, "README.md"), "utf8");
    expect(readme).toContain("src/Board.tsx");
    expect(readme).not.toContain("Board.vue");
    const agents = await readFile(join(dir, "AGENTS.md"), "utf8");
    expect(agents).toContain("@takumi-mr/uge-sdk/react");
    expect(agents).toContain('useBoardI18n().t("games.my_board.…")');
    expect(agents).not.toContain("vueBoard");
  });
});
