import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import AdminExtensionStoreView from "@/views/AdminExtensionStoreView.vue";
import i18n from "@/i18n";
import { useAuthStore } from "@/store/auth";
import {
  ExtensionAdminError,
  useExtensionsAdminStore,
  type CatalogEntryView,
  type CatalogRepositoryView,
} from "@/store/extensionsAdmin";

vi.mock("vue-router", () => ({ useRouter: () => ({ push: vi.fn() }) }));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

const REPO = "https://example.com/uge-repository.json";

const repository = (over: Partial<CatalogRepositoryView> = {}): CatalogRepositoryView => ({
  url: REPO,
  name: null,
  origin: "admin",
  hasToken: false,
  addedBy: "admin",
  addedAt: "2026-10-01T00:00:00.000Z",
  ok: true,
  error: null,
  title: "Example",
  description: null,
  fetchedAt: "2026-10-19T00:00:00.000Z",
  count: 2,
  ...over,
});

const entry = (
  id: string,
  name: string,
  over: Partial<CatalogEntryView> = {},
  game: Partial<CatalogEntryView["latest"]["games"][number]> = {},
): CatalogEntryView => {
  const latest = {
    version: "1.1.0",
    sdk: "0.1.15",
    compatible: true,
    size: 2048,
    publishedAt: "2026-10-18T00:00:00.000Z",
    signedBy: "abcd1234abcd1234",
    games: [
      {
        type: id.replace(/\W/g, "_"),
        version: "1.0.0",
        name,
        emoji: "🃏",
        minPlayers: 2,
        maxPlayers: 4,
        category: "Card Games",
        ...game,
      },
    ],
  };
  return {
    repository: REPO,
    repositoryName: "Example",
    id,
    name,
    description: `${name} description`,
    author: null,
    homepage: null,
    tags: [],
    latest,
    versions: [latest, { ...latest, version: "1.0.0" }],
    installed: null,
    status: "available",
    ...over,
  };
};

function mountView(catalog: CatalogEntryView[], repositories = [repository()]) {
  (i18n.global.locale as unknown as { value: string }).value = "en";
  const auth = useAuthStore();
  vi.spyOn(auth, "fetchProfile").mockImplementation(async () => {
    auth.isAdmin = true;
  });
  const store = useExtensionsAdminStore();
  vi.spyOn(store, "fetchCatalog").mockImplementation(async () => {
    store.catalog = catalog;
    store.repositories = repositories;
  });
  const vuetify = createVuetify({ components, directives });
  const wrapper = mount(AdminExtensionStoreView, {
    global: { plugins: [vuetify, i18n] },
    attachTo: document.body,
  });
  return { wrapper, store };
}

describe("AdminExtensionStoreView", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.setItem("game_token", "tok");
    setActivePinia(createPinia());
  });

  it("カタログを並べ、状態ごとにボタンを出し分ける（更新があるものを先に）", async () => {
    const { wrapper } = mountView([
      entry("@x/uno", "UNO"),
      entry("@x/skull", "Skull", {
        status: "update",
        installed: { versions: ["1.0.0"], activeVersion: "1.0.0", enabled: true, source: "store" },
      }),
      entry("@x/wordle", "Wordle", {
        status: "installed",
        installed: { versions: ["1.1.0"], activeVersion: "1.1.0", enabled: true, source: "store" },
      }),
      entry("@x/future", "Future", { status: "incompatible" }),
    ]);
    await flushPromises();

    const titles = wrapper.findAll(".v-card-title").map((t) => t.text());
    expect(titles.slice(0, 4)).toEqual(["Skull", "UNO", "Wordle", "Future"]);
    expect(wrapper.find('[data-testid="install-@x/uno"]').text()).toContain("Install");
    expect(wrapper.find('[data-testid="install-@x/skull"]').text()).toContain("Update to v1.1.0");
    expect(wrapper.find('[data-testid="installed-@x/skull"]').text()).toContain("Using v1.0.0");
    expect(wrapper.find('[data-testid="status-@x/wordle"]').text()).toContain("Installed");
    expect(wrapper.find('[data-testid="status-@x/future"]').text()).toContain("Not supported");
    expect(wrapper.find('[data-testid="entry-@x/uno"]').text()).toContain("2–4 players");
    expect(wrapper.text()).toContain("Card games");
    expect(wrapper.find('[data-testid="unsigned-@x/uno"]').exists()).toBe(false);
  });

  it("検索と状態の絞り込み", async () => {
    const { wrapper } = mountView([
      entry("@x/uno", "UNO"),
      entry("@x/skull", "Skull", { status: "update", tags: ["bluff"] }),
    ]);
    await flushPromises();
    await wrapper.find('[data-testid="search"] input').setValue("bluff");
    expect(wrapper.find('[data-testid="entry-@x/skull"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="entry-@x/uno"]').exists()).toBe(false);

    await wrapper.find('[data-testid="search"] input').setValue("");
    await wrapper.find('[data-testid="filter-update"]').trigger("click");
    expect(wrapper.find('[data-testid="entry-@x/uno"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="entry-@x/skull"]').exists()).toBe(true);
  });

  it("ロケールの文言で名前・説明を出す", async () => {
    const { wrapper } = mountView([
      entry("@x/love", "Love Letter", {}, { messages: { en: { name: "Love Letter (EN)" } } }),
    ]);
    await flushPromises();
    expect(wrapper.find('[data-testid="entry-@x/love"]').text()).toContain("Love Letter (EN)");
  });

  it("インストールするとストアに頼み、結果を知らせる。失敗は理由を出す", async () => {
    const { wrapper, store } = mountView([entry("@x/uno", "UNO")]);
    await flushPromises();
    const install = vi.spyOn(store, "installFromCatalog").mockResolvedValueOnce({
      version: "1.1.0",
      reports: [],
    });
    await wrapper.find('[data-testid="install-@x/uno"]').trigger("click");
    await flushPromises();
    expect(install).toHaveBeenCalledWith(REPO, "@x/uno", undefined);
    expect(wrapper.find('[data-testid="notice"]').text()).toContain("Installed UNO (v1.1.0)");

    install.mockRejectedValueOnce(new ExtensionAdminError("UNTRUSTED_KEY", 422, "untrusted"));
    await wrapper.find('[data-testid="install-@x/uno"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="error"]').text()).toContain("not trust");
  });

  it("詳細で版を選んでインストールできる", async () => {
    const { wrapper, store } = mountView([
      entry("@x/uno", "UNO", {
        status: "installed",
        installed: { versions: ["1.1.0"], activeVersion: "1.1.0", enabled: true, source: "store" },
      }),
    ]);
    await flushPromises();
    const install = vi
      .spyOn(store, "installFromCatalog")
      .mockResolvedValue({ version: "1.0.0", reports: [] });
    await wrapper.find('[data-testid="entry-@x/uno"]').trigger("click");
    await flushPromises();
    const details = document.querySelector('[data-testid="details"]');
    expect(details?.textContent).toContain("abcd1234abcd1234");
    // 入れた版にはボタンが無く、入れていない版にはある
    expect(document.querySelector('[data-testid="install-version-1.1.0"]')).toBeNull();
    (document.querySelector('[data-testid="install-version-1.0.0"]') as HTMLElement).click();
    await flushPromises();
    expect(install).toHaveBeenCalledWith(REPO, "@x/uno", "1.0.0");
  });

  it("リポジトリの追加・読めないリポジトリの警告・環境変数のものは外せない", async () => {
    const { wrapper, store } = mountView(
      [],
      [
        repository({ url: "https://env.example.com/index.json", origin: "env" }),
        repository({ ok: false, error: "HTTP 404" }),
      ],
    );
    await flushPromises();
    expect(wrapper.text()).toContain("HTTP 404");
    expect(wrapper.find('[data-testid="remove-https://env.example.com/index.json"]').exists()).toBe(
      false,
    );
    expect(wrapper.find(`[data-testid="remove-${REPO}"]`).exists()).toBe(true);

    const add = vi.spyOn(store, "addRepository").mockResolvedValue();
    await wrapper
      .find('[data-testid="repo-url"] input')
      .setValue(" https://new.example.com/r.json ");
    await wrapper.find('[data-testid="repo-token"] input').setValue("tok");
    await wrapper.find('[data-testid="add-repo"]').trigger("click");
    await flushPromises();
    expect(add).toHaveBeenCalledWith({ url: "https://new.example.com/r.json", token: "tok" });
    expect(wrapper.find('[data-testid="notice"]').text()).toContain("Added the repository");
  });

  it("カタログに署名の記録が無いものには印を付ける", async () => {
    const unsigned = entry("@x/plain", "Plain");
    unsigned.latest = { ...unsigned.latest, signedBy: null };
    const { wrapper } = mountView([unsigned]);
    await flushPromises();
    expect(wrapper.find('[data-testid="unsigned-@x/plain"]').text()).toContain("Unsigned");
  });

  it("リポジトリが無ければ案内を出す", async () => {
    const { wrapper } = mountView([], []);
    await flushPromises();
    expect(wrapper.find('[data-testid="no-repositories"]').exists()).toBe(true);
  });
});
