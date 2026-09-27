// サーバーから読み込んだ拡張機能（バンドル）が、ゲーム一覧・文言・盤面に後から加わること。
// バンドルの中身（import）は差し替え、manifest の検査・登録・画面側の追従を確かめる。
import { afterEach, describe, expect, it, vi } from "vitest";
import { computed } from "vue";
import { SDK_VERSION, type ExtensionManifest } from "@engine/sdk/extension/bundle";
import { defineGameExtension, defineGameBoard } from "@engine/sdk/ui";
import tictactoe from "@engine/ext-tictactoe";
import {
  getGameCatalog,
  getGameCatalogEntry,
  getGameUI,
  hasGameBoard,
  loadGameBoard,
} from "@/games/registry";
import { gameRegistry } from "@engine/extension-host";
import i18n from "@/i18n";
import { ensureRemoteGameVersion, loadRemoteExtensions } from "@/extensionBundles/remoteExtensions";

const base = tictactoe[0]!;
const board = defineGameBoard({ mount: () => ({ update() {}, unmount() {} }) });

/** 組み込みの三目並べのルールを別の type で配るバンドル（version: 拡張機能の版、rulesVersion: ゲームのルールの版） */
function bundleFor(
  type: string,
  { version = "1.0.0", rulesVersion = base.version, name = `Remote ${type}` } = {},
) {
  const extension = defineGameExtension({
    ...base,
    type,
    version: rulesVersion,
    name,
    ui: {
      category: "Puzzles",
      board: async () => ({ default: board }),
      messages: {
        en: { name: `Remote ${type}`, description: "from a bundle" },
        ja: { name: `リモート ${type}`, description: "バンドルから" },
      },
    },
  });
  const manifest: ExtensionManifest = {
    format: 1,
    id: `@test/${type}`,
    version,
    sdk: SDK_VERSION,
    entry: "index.js",
    serverEntry: "server/index.js",
    styles: ["index.css"],
    games: [{ type, version: rulesVersion, name }],
    files: {},
  };
  return { extension, manifest };
}

function mockServer(items: { baseUrl: string; manifest: unknown; active?: boolean }[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(items), { status: 200 })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** URL → モジュールの表から import する */
const importFrom = (modules: Record<string, unknown>) => async (url: string) => {
  if (!(url in modules)) throw new Error(`not found: ${url}`);
  return modules[url];
};

describe("loadRemoteExtensions", () => {
  it("バンドルのゲームを登録し、一覧・文言・盤面・スタイルが後から加わる", async () => {
    const { extension, manifest } = bundleFor("remote_tictactoe");
    mockServer([{ baseUrl: "/extensions/files/remote/", manifest }]);
    const importModule = importFrom({
      "http://api.test/extensions/files/remote/index.js": { default: [extension] },
    });

    const catalogTypes = computed(() => getGameCatalog().map((g) => g.type));
    expect(catalogTypes.value).not.toContain("remote_tictactoe");

    const registered = await loadRemoteExtensions("http://api.test", { importModule });
    expect(registered).toEqual(["remote_tictactoe"]);

    // computed が作り直された一覧に追従する
    expect(catalogTypes.value).toContain("remote_tictactoe");
    expect(getGameCatalogEntry("remote_tictactoe")?.category).toBe("Puzzles");
    expect(hasGameBoard("remote_tictactoe")).toBe(true);
    expect(await loadGameBoard("remote_tictactoe")).toBe(board);
    expect(["リモート remote_tictactoe", "Remote remote_tictactoe"]).toContain(
      i18n.global.t("games.remote_tictactoe.name"),
    );
    const link = document.querySelector<HTMLLinkElement>("link[data-uge-extension]");
    expect(link?.href).toBe("http://api.test/extensions/files/remote/index.css");
  });

  it("manifest とエントリの中身が食い違うバンドル・組み込みと同じ type のバンドルは登録しない", async () => {
    const mismatch = bundleFor("remote_mismatch");
    const clash = bundleFor("tictactoe");
    mockServer([
      {
        baseUrl: "/extensions/files/mismatch/",
        manifest: { ...mismatch.manifest, games: [{ type: "other", version: "1.0.0", name: "x" }] },
      },
      { baseUrl: "/extensions/files/clash/", manifest: clash.manifest },
    ]);
    const importModule = importFrom({
      "http://api.test/extensions/files/mismatch/index.js": { default: [mismatch.extension] },
      "http://api.test/extensions/files/clash/index.js": { default: [clash.extension] },
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await loadRemoteExtensions("http://api.test", { importModule })).toEqual([]);
    expect(error).toHaveBeenCalledTimes(2);
    expect(getGameCatalogEntry("remote_mismatch")).toBeUndefined();
    // 組み込みの三目並べはそのまま
    expect(getGameCatalogEntry("tictactoe")?.name).toBe(base.name);
    error.mockRestore();
  });

  it("一覧が取れなくても例外にせず、何も登録しない", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await loadRemoteExtensions("http://api.test")).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("読み込み済みのバンドルは読み直さず、一覧から消えたバンドルのゲームはゲーム一覧から隠す", async () => {
    const { extension, manifest } = bundleFor("remote_toggle");
    const item = { baseUrl: "/extensions/files/toggle/", manifest };
    const importModule = vi.fn(async () => ({ default: [extension] }));

    mockServer([item]);
    expect(await loadRemoteExtensions("http://api.test", { importModule })).toEqual([
      "remote_toggle",
    ]);
    // 2 回目は読み直さない（登録済みの type を二重に登録しようとしない）
    expect(await loadRemoteExtensions("http://api.test", { importModule })).toEqual([]);
    expect(importModule).toHaveBeenCalledTimes(1);
    expect(getGameCatalog().map((g) => g.type)).toContain("remote_toggle");

    // 管理画面で無効にされた → 一覧から消える。既存の部屋のためにメタ情報は引ける
    mockServer([]);
    await loadRemoteExtensions("http://api.test", { importModule });
    expect(getGameCatalog().map((g) => g.type)).not.toContain("remote_toggle");
    expect(getGameCatalogEntry("remote_toggle")).toBeDefined();

    // 有効に戻された
    mockServer([item]);
    await loadRemoteExtensions("http://api.test", { importModule });
    expect(getGameCatalog().map((g) => g.type)).toContain("remote_toggle");
    expect(importModule).toHaveBeenCalledTimes(1);
  });

  it("新しい版が現行になり、古い版は現行を変えずに（部屋・リプレイのために）読み込める", async () => {
    const v1 = bundleFor("remote_versioned", {
      version: "1.0.0",
      rulesVersion: "1.0.0",
      name: "V1",
    });
    const v2 = bundleFor("remote_versioned", {
      version: "2.0.0",
      rulesVersion: "2.0.0",
      name: "V2",
    });
    const items = {
      v1: { baseUrl: "/extensions/files/v1/", manifest: v1.manifest },
      v2: { baseUrl: "/extensions/files/v2/", manifest: v2.manifest },
    };
    const importModule = importFrom({
      "http://api.test/extensions/files/v1/index.js": { default: [v1.extension] },
      "http://api.test/extensions/files/v2/index.js": { default: [v2.extension] },
    });

    // v1 だけがある
    mockServer([{ ...items.v1, active: true }]);
    await loadRemoteExtensions("http://api.test", { importModule });
    expect(getGameCatalogEntry("remote_versioned")?.name).toBe("V1");

    // v2 に更新された（v1 は active でなくなる）
    mockServer([
      { ...items.v1, active: false },
      { ...items.v2, active: true },
    ]);
    await loadRemoteExtensions("http://api.test", { importModule });
    expect(getGameCatalogEntry("remote_versioned")?.name).toBe("V2");
    expect(getGameCatalog().map((g) => g.type)).toContain("remote_versioned");
    // 読み込み済みの v1 はそのまま部屋の版として引ける
    expect(
      await ensureRemoteGameVersion("remote_versioned", "1.0.0", {
        importModule,
        apiBase: "http://api.test",
      }),
    ).toBe(true);
    expect(gameRegistry.resolveDefinition("remote_versioned", "1.0.0")?.name).toBe("V1");
    expect(getGameUI("remote_versioned", "1.0.0")).toBeDefined();

    // v1 に戻された
    mockServer([
      { ...items.v1, active: true },
      { ...items.v2, active: false },
    ]);
    await loadRemoteExtensions("http://api.test", { importModule });
    expect(getGameCatalogEntry("remote_versioned")?.name).toBe("V1");
  });

  it("現行でない版の部屋を開くと、その版のバンドルを現行を変えずに読み込む", async () => {
    const v1 = bundleFor("remote_lazy", { version: "1.0.0", rulesVersion: "1.0.0", name: "Lazy1" });
    const v2 = bundleFor("remote_lazy", { version: "2.0.0", rulesVersion: "2.0.0", name: "Lazy2" });
    const importModule = vi.fn(
      importFrom({
        "http://api.test/extensions/files/l1/index.js": { default: [v1.extension] },
        "http://api.test/extensions/files/l2/index.js": { default: [v2.extension] },
      }),
    );
    const list = [
      { baseUrl: "/extensions/files/l1/", manifest: v1.manifest, active: false },
      { baseUrl: "/extensions/files/l2/", manifest: v2.manifest, active: true },
    ];
    mockServer(list);
    await loadRemoteExtensions("http://api.test", { importModule });
    expect(importModule).toHaveBeenCalledTimes(1);
    expect(gameRegistry.getDefinitionVersion("remote_lazy", "1.0.0")).toBeUndefined();

    mockServer(list);
    expect(
      await ensureRemoteGameVersion("remote_lazy", "1.0.0", {
        importModule,
        apiBase: "http://api.test",
      }),
    ).toBe(true);
    expect(gameRegistry.getDefinitionVersion("remote_lazy", "1.0.0")?.name).toBe("Lazy1");
    // 現行は v2 のまま
    expect(getGameCatalogEntry("remote_lazy")?.name).toBe("Lazy2");
    // 動かせる版が無ければ false
    mockServer(list);
    expect(
      await ensureRemoteGameVersion("remote_lazy", "9.0.0", {
        importModule,
        apiBase: "http://api.test",
      }),
    ).toBe(false);
  });
});
