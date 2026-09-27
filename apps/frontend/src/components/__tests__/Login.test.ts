import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import Login from "@/components/Login.vue";
import i18n from "@/i18n";
import { AuthError, useAuthStore } from "@/store/auth";

const push = vi.fn();
vi.mock("vue-router", () => ({ useRouter: () => ({ push }) }));

// v-app のレイアウト計算が ResizeObserver を使うが jsdom にはないので空実装を置く
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

// Vuetify + i18n（英語固定）を差し込んで mount する。v-app / v-main を含むので attachTo は不要
function mountLogin() {
  // legacy: false なので実体は Ref。型は createI18n のジェネリクス指定で string に見えている
  (i18n.global.locale as unknown as { value: string }).value = "en";
  const vuetify = createVuetify({ components, directives });
  return mount(Login, { global: { plugins: [vuetify, i18n] } });
}

const setInput = async (wrapper: ReturnType<typeof mountLogin>, testId: string, value: string) => {
  await wrapper.find(`[data-testid="${testId}"] input`).setValue(value);
};

describe("Login", () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    push.mockClear();
  });

  it("ログインタブではユーザー名とパスワードを送り、成功したら /selection へ", async () => {
    const wrapper = mountLogin();
    const store = useAuthStore();
    const login = vi.spyOn(store, "login").mockResolvedValue();
    const register = vi.spyOn(store, "register").mockResolvedValue();

    expect(wrapper.find('[data-testid="password-confirm"]').exists()).toBe(false);
    await setInput(wrapper, "username", "  Alice ");
    await setInput(wrapper, "password", "secret-pass");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(login).toHaveBeenCalledWith("Alice", "secret-pass");
    expect(register).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/selection");
    expect(wrapper.find('[data-testid="error"]').exists()).toBe(false);
  });

  it("登録タブでは確認欄が出て、一致しなければ送信せずにエラーを出す", async () => {
    const wrapper = mountLogin();
    const store = useAuthStore();
    const register = vi.spyOn(store, "register").mockResolvedValue();

    await wrapper.find('[data-testid="tab-register"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="password-confirm"]').exists()).toBe(true);

    await setInput(wrapper, "username", "Alice");
    await setInput(wrapper, "password", "secret-pass");
    await setInput(wrapper, "password-confirm", "secret-pas");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(register).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="error"]').text()).toContain("Passwords do not match");

    await setInput(wrapper, "password-confirm", "secret-pass");
    await wrapper.find("form").trigger("submit");
    await flushPromises();
    expect(register).toHaveBeenCalledWith("Alice", "secret-pass");
    expect(push).toHaveBeenCalledWith("/selection");
  });

  it("サーバーのエラーコードは翻訳して表示する", async () => {
    const wrapper = mountLogin();
    const store = useAuthStore();
    vi.spyOn(store, "login").mockRejectedValue(new AuthError("INVALID_CREDENTIALS"));

    await setInput(wrapper, "username", "Alice");
    await setInput(wrapper, "password", "wrong");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(wrapper.find('[data-testid="error"]').text()).toContain(
      "Incorrect username or password",
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("ゲストタブでは表示名を入力して送信し、成功したら /selection へ", async () => {
    const wrapper = mountLogin();
    const store = useAuthStore();
    const loginAsGuest = vi.spyOn(store, "loginAsGuest").mockResolvedValue();

    await wrapper.find('[data-testid="tab-guest"]').trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="guest-display-name"]').exists()).toBe(true);
    await setInput(wrapper, "guest-display-name", "GuestHero");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(loginAsGuest).toHaveBeenCalledWith("GuestHero");
    expect(push).toHaveBeenCalledWith("/selection");
  });

  it("ゲストタブで表示名エラーが発生した場合はエラーメッセージを表示する", async () => {
    const wrapper = mountLogin();
    const store = useAuthStore();
    vi.spyOn(store, "loginAsGuest").mockRejectedValue(new AuthError("DISPLAY_NAME_INVALID"));

    await wrapper.find('[data-testid="tab-guest"]').trigger("click");
    await flushPromises();

    await setInput(wrapper, "guest-display-name", "bad\u0000name");
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(wrapper.find('[data-testid="error"]').text()).toContain(
      "Display name must be 1-20 characters",
    );
    expect(push).not.toHaveBeenCalled();
  });
});
