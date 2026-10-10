import { describe, it, expect, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import { createI18n } from "vue-i18n";
import DevModeToggle from "@/components/DevModeToggle.vue";
import { useUIStore } from "@/store/ui";

function mountToggle() {
  const vuetify = createVuetify({ components, directives });
  const i18n = createI18n({ legacy: false, locale: "ja", missingWarn: false, fallbackWarn: false });
  return mount(DevModeToggle, { global: { plugins: [vuetify, i18n] } });
}

describe("DevModeToggle", () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it("押すと開発者モードが切り替わり、アイコンも変わる", async () => {
    const wrapper = mountToggle();
    const button = wrapper.find('[data-test="dev-mode-toggle"]');
    expect(wrapper.find(".v-icon").classes()).toContain("mdi-bug-outline");
    await button.trigger("click");
    expect(useUIStore().devMode).toBe(true);
    expect(wrapper.find(".v-icon").classes()).toContain("mdi-bug");
    await button.trigger("click");
    expect(useUIStore().devMode).toBe(false);
  });
});
