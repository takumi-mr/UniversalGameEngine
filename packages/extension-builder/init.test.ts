// uge-ext init: 雛形から、リポジトリの外で拡張機能を作るプロジェクトを作る
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SDK_PACKAGE_NAME, SDK_VERSION } from "@engine/sdk/extension/bundle";
import {
  BUILDER_PACKAGE_NAME,
  BUILDER_VERSION,
  InitError,
  PROJECT_DEPENDENCY_RANGES,
  TEMPLATE_FILES,
  initExtension,
} from "@engine/extension-builder/init";

const REPO = join(import.meta.dir, "..", "..");
const TEMPLATE = join(REPO, "packages", "sdk", "templates", "game-extension");

interface PackageJson {
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}
const readPackageJson = async (path: string) =>
  JSON.parse(await readFile(join(REPO, path), "utf8")) as PackageJson;

let tmp: string;
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "uge-init-"));
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("initExtension", () => {
  it("雛形を src/ に置き、SDK の import を公開名に、type を指定のものに置き換える", async () => {
    const dir = join(tmp, "dice-game");
    const result = await initExtension({ dir, templateDir: TEMPLATE, type: "dice_game" });
    expect(result.name).toBe("dice-game");
    expect(result.files).toEqual(
      expect.arrayContaining([
        "package.json",
        "tsconfig.json",
        ".npmrc",
        ".gitignore",
        "README.md",
        ...TEMPLATE_FILES.map((f) => `src/${f}`),
      ]),
    );
    for (const file of TEMPLATE_FILES) {
      const source = await readFile(join(dir, "src", file), "utf8");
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
    await initExtension({ dir, templateDir: TEMPLATE, type: "vault_duel" });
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
      templateDir: TEMPLATE,
      type: "vault_duel",
      title: "金庫破り",
    });
    expect(await readFile(join(titled, "src", "index.ts"), "utf8")).toContain('name: "金庫破り"');
  });

  it("--minimal は強化学習用の変換と効果音を入れない", async () => {
    const dir = join(tmp, "minimal");
    const result = await initExtension({ dir, templateDir: TEMPLATE, type: "lean", minimal: true });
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
        templateDir: TEMPLATE,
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
      templateDir: TEMPLATE,
      name: "@me/ext-card-battle",
    });
    expect(result).toMatchObject({ name: "@me/ext-card-battle", type: "ext_card_battle" });
  });

  it("空でないディレクトリ・不正な type / name は断る", async () => {
    const dir = join(tmp, "not-empty");
    await initExtension({ dir, templateDir: TEMPLATE });
    await expect(initExtension({ dir, templateDir: TEMPLATE })).rejects.toBeInstanceOf(InitError);
    await expect(
      initExtension({ dir: join(tmp, "t"), templateDir: TEMPLATE, type: "Bad-Type" }),
    ).rejects.toThrow("not a valid game type");
    await expect(
      initExtension({ dir: join(tmp, "n"), templateDir: TEMPLATE, name: "Bad Name" }),
    ).rejects.toThrow("not a valid package name");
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
    // 雛形と SDK の peer も同じ範囲（作者に示す版とホストが渡す版をそろえる）
    expect(sdk.peerDependencies!["vue-i18n"]).toBe(PROJECT_DEPENDENCY_RANGES["vue-i18n"]);
  });
});
