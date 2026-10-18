import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import AdminExtensionsView from "@/views/AdminExtensionsView.vue";
import i18n from "@/i18n";
import { useAuthStore } from "@/store/auth";
import { useExtensionsAdminStore, type AdminExtensionView } from "@/store/extensionsAdmin";

vi.mock("vue-router", () => ({ useRouter: () => ({ push: vi.fn() }) }));

// v-app のレイアウト計算が ResizeObserver を使うが jsdom にはないので空実装を置く
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

const ID = "@test/uno";

const version = (over: Partial<AdminExtensionView> = {}): AdminExtensionView => ({
  id: ID,
  version: "1.0.0",
  source: "store",
  state: "loaded",
  signature: { status: "trusted", keyId: "abcd", keyName: "ci" },
  enabled: true,
  active: true,
  games: [{ type: "uno", version: "1.0.0", name: "UNO" }],
  sdk: "0.1.12",
  installedBy: "admin",
  installedAt: "2026-10-01T00:00:00.000Z",
  ...over,
});

function mountView(extensions: AdminExtensionView[]) {
  (i18n.global.locale as unknown as { value: string }).value = "en";
  const auth = useAuthStore();
  vi.spyOn(auth, "fetchProfile").mockImplementation(async () => {
    auth.isAdmin = true;
  });
  const store = useExtensionsAdminStore();
  vi.spyOn(store, "fetchAll").mockImplementation(async () => {
    store.extensions = extensions;
  });
  const vuetify = createVuetify({ components, directives });
  // ダイアログは body 直下に描画されるので attachTo で document から探せるようにする
  const wrapper = mount(AdminExtensionsView, {
    global: { plugins: [vuetify, i18n] },
    attachTo: document.body,
  });
  return { wrapper, store };
}

describe("AdminExtensionsView", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.setItem("game_token", "tok");
    setActivePinia(createPinia());
  });

  it("版ごとに署名の主と、読み込まなかった理由（信頼されていない署名・停止）を出す", async () => {
    const { wrapper } = mountView([
      version({ version: "1.2.0" }),
      version({
        version: "1.1.0",
        state: "rejected",
        signature: undefined,
        active: false,
        enabled: false,
        rejection: {
          code: "UNTRUSTED_KEY",
          message: "untrusted",
          keyId: "deadbeefdeadbeef",
          revoked: null,
        },
      }),
      version({
        version: "1.0.0",
        state: "rejected",
        signature: undefined,
        active: false,
        enabled: false,
        rejection: {
          code: "REVOKED",
          message: "revoked",
          keyId: null,
          revoked: { version: "1.0.0", by: "bob", at: "2026-10-02T00:00:00.000Z", reason: "bug" },
        },
      }),
    ]);
    await flushPromises();

    const v12 = wrapper.find(`[data-testid="version-${ID}@1.2.0"]`);
    expect(v12.text()).toContain("Signed by ci");
    const v11 = wrapper.find(`[data-testid="version-${ID}@1.1.0"]`);
    expect(v11.text()).toContain("does not trust (key deadbeefdeadbeef)");
    const v10 = wrapper.find(`[data-testid="version-${ID}@1.0.0"]`);
    expect(v10.text()).toContain("This version is revoked.");
    expect(v10.text()).toContain("Revoked by bob");
    expect(v10.text()).toContain(": bug");
    // 止めた版は「止めるのをやめる」、それ以外は「この版を止める」
    expect(wrapper.find(`[data-testid="unrevoke-${ID}@1.0.0"]`).exists()).toBe(true);
    expect(wrapper.find(`[data-testid="revoke-${ID}@1.1.0"]`).exists()).toBe(true);
    expect(wrapper.find(`[data-testid="revoke-${ID}@1.2.0"]`).exists()).toBe(true);
    wrapper.unmount();
  });

  it("全ての版を読み込まなかった拡張機能は「読み込んでいません」と出し、有効・無効の切り替えを出さない", async () => {
    const { wrapper } = mountView([
      version({
        state: "rejected",
        signature: undefined,
        active: false,
        enabled: false,
        rejection: { code: "UNSIGNED", message: "unsigned", keyId: null, revoked: null },
      }),
    ]);
    await flushPromises();
    expect(wrapper.find('[data-testid="not-loaded"]').exists()).toBe(true);
    expect(wrapper.find(`[data-testid="toggle-${ID}"]`).exists()).toBe(false);
    expect(wrapper.text()).toContain("Not signed.");
    wrapper.unmount();
  });

  it("「この版を止める」は理由を聞いてから止める", async () => {
    const { wrapper, store } = mountView([version()]);
    const setRevoked = vi.spyOn(store, "setRevoked").mockResolvedValue("revoked");
    await flushPromises();

    await wrapper.find(`[data-testid="revoke-${ID}@1.0.0"]`).trigger("click");
    await flushPromises();
    const reason = document.querySelector<HTMLInputElement>('[data-testid="revoke-reason"] input');
    expect(reason).not.toBeNull();
    reason!.value = "crashes on start";
    reason!.dispatchEvent(new Event("input"));
    document.querySelector<HTMLButtonElement>('[data-testid="revoke-confirm"]')!.click();
    await flushPromises();

    expect(setRevoked).toHaveBeenCalledWith(ID, "1.0.0", true, "crashes on start");
    expect(wrapper.find('[data-testid="notice"]').text()).toContain(`Revoked ${ID} v1.0.0.`);
    wrapper.unmount();
  });
});
