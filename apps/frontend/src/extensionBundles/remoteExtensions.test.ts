// サーバーから読み込んだ拡張機能（バンドル）が、ゲーム一覧・文言・盤面に後から加わること。
// バンドルの中身（import）は差し替え、manifest の検査・登録・画面側の追従を確かめる。
import { afterEach, describe, expect, it, vi } from "vitest";
import { computed } from "vue";
import { SDK_VERSION, type ExtensionManifest } from "@engine/sdk/extension/bundle";
import { defineGameExtension, defineGameBoard } from "@engine/sdk/ui";
import tictactoe from "@engine/ext-tictactoe";
import { getGameCatalog, getGameCatalogEntry, hasGameBoard, loadGameBoard } from "@/games/registry";
import i18n from "@/i18n";
import { loadRemoteExtensions } from "@/extensionBundles/remoteExtensions";

const base = tictactoe[0]!;
const board = defineGameBoard({ mount: () => ({ update() {}, unmount() {} }) });

/** 組み込みの三目並べのルールを別の type で配るバンドル */
function bundleFor(type: string) {
  const extension = defineGameExtension({
    ...base,
    type,
    name: `Remote ${type}`,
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
    version: "1.0.0",
    sdk: SDK_VERSION,
    entry: "index.js",
    serverEntry: "server/index.js",
    styles: ["index.css"],
    games: [{ type, version: base.version, name: `Remote ${type}` }],
    files: {},
  };
  return { extension, manifest };
}

function mockServer(items: { baseUrl: string; manifest: unknown }[]) {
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
});
