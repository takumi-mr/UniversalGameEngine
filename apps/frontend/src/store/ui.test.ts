import { describe, it, expect, beforeEach, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { initialLocale, initialTheme, useUIStore } from "@/store/ui";

describe("useUIStore", () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it("保存された設定がなければ light・ブラウザの言語", () => {
    const lang = vi.spyOn(navigator, "language", "get");
    lang.mockReturnValue("ja-JP");
    expect(useUIStore().theme).toBe("light");
    expect(useUIStore().locale).toBe("ja");
    lang.mockReturnValue("en-US");
    expect(initialLocale()).toBe("en");
    lang.mockRestore();
  });

  it("起動時のテーマ・言語は保存した設定を使い、知らない値は無視する", () => {
    localStorage.setItem("user-theme", "forest");
    localStorage.setItem("user-locale", "en");
    expect(initialTheme()).toBe("forest");
    expect(initialLocale()).toBe("en");
    localStorage.setItem("user-theme", "nope");
    localStorage.setItem("user-locale", "fr");
    expect(initialTheme()).toBe("light");
    expect(["ja", "en"]).toContain(initialLocale());
  });

  it("setTheme / setLocale は状態を更新し localStorage に永続化する", () => {
    const store = useUIStore();
    store.setTheme("dark");
    store.setLocale("en");
    expect(store.theme).toBe("dark");
    expect(store.locale).toBe("en");
    expect(localStorage.getItem("user-theme")).toBe("dark");
    expect(localStorage.getItem("user-locale")).toBe("en");
  });

  it("localStorage の値を初期状態として読み込む", () => {
    localStorage.setItem("user-theme", "cyberpunk");
    localStorage.setItem("user-locale", "en");
    const store = useUIStore();
    expect(store.theme).toBe("cyberpunk");
    expect(store.locale).toBe("en");
  });

  it("開発者モードは既定で off、setDevMode で切り替えて localStorage に保存する", () => {
    const store = useUIStore();
    expect(store.devMode).toBe(false);
    store.setDevMode(true);
    expect(store.devMode).toBe(true);
    expect(localStorage.getItem("user-dev-mode")).toBe("true");
    setActivePinia(createPinia());
    expect(useUIStore().devMode).toBe(true);
  });
});
