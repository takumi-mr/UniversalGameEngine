// 管理者向けの監査ログの画面: 一覧・絞り込み・続きを読む・管理者でないときの表示
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import AdminAuditView from "@/views/AdminAuditView.vue";
import i18n from "@/i18n";
import { useAuthStore } from "@/store/auth";
import type { AuditEventView } from "@/store/auditLog";

vi.mock("vue-router", () => ({ useRouter: () => ({ push: vi.fn() }) }));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

const event = (id: string, over: Partial<AuditEventView> = {}): AuditEventView => ({
  id,
  at: "2026-10-19T00:00:00.000Z",
  actor: "root",
  action: "extension.install",
  outcome: "success",
  target: { type: "extension", id: "@x/uno" },
  detail: { version: "1.0.0", source: "upload" },
  ip: "10.0.0.1",
  ...over,
});

const ACTIONS = ["auth.login", "auth.login_failed", "extension.install"];

function mountView(pages: { events: AuditEventView[]; next: string | null }[], admin = true) {
  (i18n.global.locale as unknown as { value: string }).value = "en";
  const auth = useAuthStore();
  vi.spyOn(auth, "fetchProfile").mockImplementation(async () => {
    auth.isAdmin = admin;
  });
  const urls: string[] = [];
  const fetchMock = vi.fn(async (url: string) => {
    urls.push(url);
    const page = pages.shift() ?? { events: [], next: null };
    return new Response(JSON.stringify({ ...page, actions: ACTIONS }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  const vuetify = createVuetify({ components, directives });
  const wrapper = mount(AdminAuditView, {
    global: { plugins: [vuetify, i18n] },
    attachTo: document.body,
  });
  return { wrapper, urls };
}

describe("AdminAuditView", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.setItem("game_token", "tok");
    setActivePinia(createPinia());
  });

  it("記録を並べ、操作の名前・対象・詳細・失敗を出す", async () => {
    const { wrapper, urls } = mountView([
      {
        events: [
          event("a"),
          event("b", {
            actor: "mallory",
            action: "auth.login_failed",
            outcome: "failure",
            target: undefined,
            detail: { code: "INVALID_CREDENTIALS" },
          }),
        ],
        next: null,
      },
    ]);
    await flushPromises();
    expect(urls[0]).toContain("/audit?limit=50");
    const row = wrapper.find('[data-testid="event-a"]');
    expect(row.text()).toContain("Extension installed");
    expect(row.text()).toContain("Extension @x/uno");
    expect(row.text()).toContain("version: 1.0.0 · source: upload");
    expect(row.text()).toContain("10.0.0.1");
    expect(wrapper.find('[data-testid="event-b"]').text()).toContain("Sign-in failed");
    expect(wrapper.find('[data-testid="action-b"]').classes()).toContain("text-error");
    expect(wrapper.find('[data-testid="more"]').exists()).toBe(false);
  });

  it("続きがあれば「さらに読む」で before を付けて読み足す", async () => {
    const { wrapper, urls } = mountView([
      { events: [event("a")], next: "2026-10-18T00:00:00.000Z" },
      { events: [event("b")], next: null },
    ]);
    await flushPromises();
    await wrapper.find('[data-testid="more"]').trigger("click");
    await flushPromises();
    expect(urls[1]).toContain(`before=${encodeURIComponent("2026-10-18T00:00:00.000Z")}`);
    expect(wrapper.find('[data-testid="event-b"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="more"]').exists()).toBe(false);
  });

  it("ユーザー名で絞り込む", async () => {
    const { wrapper, urls } = mountView([
      { events: [], next: null },
      { events: [], next: null },
    ]);
    await flushPromises();
    expect(wrapper.find('[data-testid="empty"]').exists()).toBe(true);
    await wrapper.find('[data-testid="filter-actor"] input').setValue(" alice ");
    await wrapper.find("form").trigger("submit");
    await flushPromises();
    expect(urls[1]).toContain("actor=alice");
  });

  it("管理者でなければ読まずに案内を出す", async () => {
    const { wrapper, urls } = mountView([], false);
    await flushPromises();
    expect(wrapper.find('[data-testid="not-admin"]').exists()).toBe(true);
    expect(urls).toHaveLength(0);
  });
});
