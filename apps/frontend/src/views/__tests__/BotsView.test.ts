import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import BotsView from "@/views/BotsView.vue";
import i18n from "@/i18n";
import { BotApiError, useBotStore, type BotView } from "@/store/bots";

const push = vi.fn();
vi.mock("vue-router", () => ({ useRouter: () => ({ push }) }));

// v-app のレイアウト計算が ResizeObserver を使うが jsdom にはないので空実装を置く
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

const bot = (over: Partial<BotView> = {}): BotView => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Shogi-kun",
  ownerUserId: "alice",
  gameTypes: ["shogi"],
  visibility: "private",
  online: true,
  evaluator: false,
  mine: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

function mountView() {
  (i18n.global.locale as unknown as { value: string }).value = "en";
  const vuetify = createVuetify({ components, directives });
  // ダイアログは body 直下に描画されるので attachTo で document から探せるようにする
  return mount(BotsView, { global: { plugins: [vuetify, i18n] }, attachTo: document.body });
}

describe("BotsView", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.setItem("game_token", "tok");
    localStorage.setItem("game_username", "alice");
    setActivePinia(createPinia());
    push.mockClear();
  });

  it("自分のボットをオンライン状態・公開範囲・対応ゲーム付きで一覧し、無ければ空表示", async () => {
    const store = useBotStore();
    vi.spyOn(store, "fetchMine").mockImplementation(async () => {
      store.mine = [
        bot(),
        bot({ id: "2", name: "Go-chan", online: false, visibility: "public", gameTypes: ["go"] }),
      ];
    });
    vi.spyOn(store, "fetchPlayableGameTypes").mockResolvedValue(["shogi", "go"]);
    const wrapper = mountView();
    await flushPromises();

    const first = wrapper.find(`[data-testid="bot-${bot().id}"]`);
    expect(first.text()).toContain("Shogi-kun");
    expect(first.text()).toContain("Online");
    expect(first.text()).toContain("Private");
    expect(first.text()).toContain("Shogi");
    const second = wrapper.find('[data-testid="bot-2"]');
    expect(second.text()).toContain("Offline");
    expect(second.text()).toContain("Public");
    expect(wrapper.find('[data-testid="empty"]').exists()).toBe(false);

    store.mine = [];
    await flushPromises();
    expect(wrapper.find('[data-testid="empty"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("登録するとトークンが 1 回だけ表示される", async () => {
    const store = useBotStore();
    vi.spyOn(store, "fetchMine").mockResolvedValue();
    vi.spyOn(store, "fetchPlayableGameTypes").mockImplementation(async () => {
      store.playableGameTypes = ["shogi"];
      return ["shogi"];
    });
    const register = vi
      .spyOn(store, "register")
      .mockResolvedValue({ bot: bot(), token: "ugeb_secret" });
    const wrapper = mountView();
    await flushPromises();

    await wrapper.find('[data-testid="open-register"]').trigger("click");
    await flushPromises();
    const name = document.querySelector('[data-testid="bot-name"] input') as HTMLInputElement;
    name.value = "Shogi-kun";
    name.dispatchEvent(new Event("input"));
    // 対応ゲームはストアの値を直接使って選ぶ（v-select の操作は DOM 経由だと煩雑なので vm から）
    const vm = wrapper.vm as unknown as { form: { gameTypes: string[] } };
    vm.form.gameTypes = ["shogi"];
    await flushPromises();

    (document.querySelector('[data-testid="bot-submit"]') as HTMLButtonElement).click();
    await flushPromises();

    expect(register).toHaveBeenCalledWith({
      name: "Shogi-kun",
      gameTypes: ["shogi"],
      visibility: "private",
    });
    const token = document.querySelector('[data-testid="bot-token"] input') as HTMLInputElement;
    expect(token.value).toBe("ugeb_secret");
    wrapper.unmount();
  });

  it("API のエラーコードは翻訳して表示する", async () => {
    const store = useBotStore();
    vi.spyOn(store, "fetchMine").mockRejectedValue(new BotApiError("NETWORK", 0));
    vi.spyOn(store, "fetchPlayableGameTypes").mockResolvedValue([]);
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="error"]').text()).toContain("Could not reach the server");
    wrapper.unmount();
  });
});
