import { describe, it, expect, beforeEach, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import SettingsView from "@/views/SettingsView.vue";
import i18n from "@/i18n";
import { useUIStore } from "@/store/ui";
import { useAuthStore } from "@/store/auth";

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

// fetch の呼び出しを記録し、パスごとに応答を返す
const calls: { url: string; init?: RequestInit }[] = [];
let respond: (url: string, init?: RequestInit) => Response = () =>
  new Response(JSON.stringify({ userId: "alice", createdAt: "2026-01-02T00:00:00.000Z" }), {
    status: 200,
  });
vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
  calls.push({ url, init });
  return Promise.resolve(respond(url, init));
});

function mountView() {
  (i18n.global.locale as unknown as { value: string }).value = "en";
  const vuetify = createVuetify({ components, directives });
  return mount(SettingsView, { global: { plugins: [vuetify, i18n] } });
}

describe("SettingsView", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("game_token", "tok");
    localStorage.setItem("game_username", "alice");
    setActivePinia(createPinia());
    push.mockClear();
    calls.length = 0;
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

  it("登録ユーザーはユーザー名と登録日が出て、パスワードを変えられる", async () => {
    respond = (url) =>
      url.endsWith("/auth/password")
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify({ userId: "alice", createdAt: "2026-01-02T00:00:00.000Z" }));
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="account"]').text()).toContain("alice");
    expect(useAuthStore().createdAt).toBe("2026-01-02T00:00:00.000Z");
    expect(wrapper.find('[data-testid="display-name-form"]').exists()).toBe(false);

    await wrapper.find('[data-testid="password-panel"] button').trigger("click");
    await flushPromises();
    await wrapper.find('[data-testid="current-password"] input').setValue("old-password");
    await wrapper.find('[data-testid="new-password"] input').setValue("new-password-1");
    await wrapper.find('[data-testid="new-password-confirm"] input').setValue("mismatch-1");
    await wrapper.find('[data-testid="password-form"]').trigger("submit");
    await flushPromises();
    expect(wrapper.find('[data-testid="account-error"]').text()).toContain("do not match");
    expect(calls.some((c) => c.url.endsWith("/auth/password"))).toBe(false);

    await wrapper.find('[data-testid="new-password-confirm"] input').setValue("new-password-1");
    await wrapper.find('[data-testid="password-form"]').trigger("submit");
    await flushPromises();
    const call = calls.find((c) => c.url.endsWith("/auth/password"));
    expect(JSON.parse(String(call?.init?.body))).toEqual({
      currentPassword: "old-password",
      newPassword: "new-password-1",
    });
    expect(wrapper.find('[data-testid="account-notice"]').exists()).toBe(true);
  });

  it("パスワードの変更が拒否されたら理由を出す", async () => {
    respond = (url) =>
      url.endsWith("/auth/password")
        ? new Response(JSON.stringify({ code: "INVALID_CREDENTIALS" }), { status: 401 })
        : new Response(JSON.stringify({ userId: "alice", createdAt: "2026-01-02T00:00:00.000Z" }));
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('[data-testid="password-panel"] button').trigger("click");
    await flushPromises();
    await wrapper.find('[data-testid="current-password"] input').setValue("wrong");
    await wrapper.find('[data-testid="new-password"] input').setValue("new-password-1");
    await wrapper.find('[data-testid="new-password-confirm"] input').setValue("new-password-1");
    await wrapper.find('[data-testid="password-form"]').trigger("submit");
    await flushPromises();
    expect(wrapper.find('[data-testid="account-error"]').exists()).toBe(true);
    // ログイン状態は保ったまま
    expect(useAuthStore().token).toBe("tok");
  });

  it("ゲストは表示名を変えられる", async () => {
    localStorage.setItem("game_username", "guest_abc");
    localStorage.setItem("game_display_name", "Guest");
    localStorage.setItem("game_is_guest", "true");
    setActivePinia(createPinia());
    respond = (url, init) =>
      url.endsWith("/auth/guest") && init?.method === "PATCH"
        ? new Response(JSON.stringify({ token: "tok2", userId: "guest_abc", displayName: "Neko" }))
        : new Response(
            JSON.stringify({ userId: "guest_abc", isGuest: true, displayName: "Guest" }),
          );
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="password-panel"]').exists()).toBe(false);
    await wrapper.find('[data-testid="display-name"] input').setValue("Neko");
    await wrapper.find('[data-testid="display-name-form"]').trigger("submit");
    await flushPromises();
    expect(useAuthStore().displayName).toBe("Neko");
    expect(useAuthStore().token).toBe("tok2");
    expect(wrapper.find('[data-testid="account-notice"]').exists()).toBe(true);
  });

  it("ログアウトでログイン画面へ", async () => {
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('[data-testid="logout"]').trigger("click");
    expect(useAuthStore().token).toBeNull();
    expect(push).toHaveBeenCalledWith("/login");
  });
});
