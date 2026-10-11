import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import SettingsView from "@/views/SettingsView.vue";
import i18n from "@/i18n";
import { useUIStore } from "@/store/ui";

const push = vi.fn();
vi.mock("vue-router", () => ({ useRouter: () => ({ push }) }));

// v-app のレイアウト計算が ResizeObserver を使うが jsdom にはないので空実装を置く
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
// v-switch が prefers-reduced-motion を見るが jsdom には matchMedia がない
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
}));

function mountView() {
  (i18n.global.locale as unknown as { value: string }).value = "en";
  const vuetify = createVuetify({ components, directives });
  return mount(SettingsView, { global: { plugins: [vuetify, i18n] } });
}

describe("SettingsView", () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    push.mockClear();
  });

  it("開発者モードのスイッチで設定が切り替わり、保存される", async () => {
    const wrapper = mountView();
    const input = wrapper.find('[data-testid="dev-mode"] input');
    expect((input.element as HTMLInputElement).checked).toBe(false);
    await input.setValue(true);
    expect(useUIStore().devMode).toBe(true);
    expect(localStorage.getItem("user-dev-mode")).toBe("true");
    await input.setValue(false);
    expect(useUIStore().devMode).toBe(false);
  });

  it("戻るでゲーム一覧へ", async () => {
    const wrapper = mountView();
    await wrapper.find('[data-testid="back"]').trigger("click");
    expect(push).toHaveBeenCalledWith("/selection");
  });
});
