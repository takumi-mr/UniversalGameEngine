import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { AuthError, useAuthStore } from "@/store/auth";
import { API_BASE_URL } from "@/config";

/** fetch のモック。status と JSON ボディを返す */
const mockFetch = (status: number, body: unknown) => {
  const fn = vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
  vi.stubGlobal("fetch", fn);
  return fn;
};

describe("useAuthStore", () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("login は /auth/login にユーザー名とパスワードを送り、トークンを保持する", async () => {
    const fetchMock = mockFetch(200, { token: "tok", userId: "Alice" });
    const store = useAuthStore();
    expect(store.isLoggedIn).toBe(false);

    await store.login("Alice", "secret-pass");

    expect(fetchMock).toHaveBeenCalledWith(
      `${API_BASE_URL}/auth/login`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ username: "Alice", password: "secret-pass" }),
      }),
    );
    expect(store.isLoggedIn).toBe(true);
    expect(store.username).toBe("Alice");
    expect(store.token).toBe("tok");
    expect(localStorage.getItem("game_username")).toBe("Alice");
    expect(localStorage.getItem("game_token")).toBe("tok");
  });

  it("register は /auth/register を呼ぶ", async () => {
    const fetchMock = mockFetch(201, { token: "tok", userId: "Alice" });
    const store = useAuthStore();
    await store.register("Alice", "secret-pass");
    const firstCall: unknown[] = fetchMock.mock.calls[0]!;
    expect(firstCall[0]).toBe(`${API_BASE_URL}/auth/register`);
    expect(store.isLoggedIn).toBe(true);
  });

  it("失敗時はサーバーのエラーコードを持つ AuthError を投げ、状態は変えない", async () => {
    mockFetch(409, { error: "Username is already taken", code: "USERNAME_TAKEN" });
    const store = useAuthStore();
    const err = await store.register("Alice", "secret-pass").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect((err as AuthError).code).toBe("USERNAME_TAKEN");
    expect((err as AuthError).message).toBe("Username is already taken");
    expect(store.isLoggedIn).toBe(false);
    expect(localStorage.getItem("game_token")).toBeNull();
  });

  it("未知のコード・JSON でない応答は UNKNOWN、接続失敗は NETWORK", async () => {
    mockFetch(500, { error: "boom", code: "SOMETHING_ELSE" });
    const store = useAuthStore();
    let err = await store.login("Alice", "x").catch((e: unknown) => e);
    expect((err as AuthError).code).toBe("UNKNOWN");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 502, json: async () => Promise.reject() })),
    );
    err = await store.login("Alice", "x").catch((e: unknown) => e);
    expect((err as AuthError).code).toBe("UNKNOWN");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    err = await store.login("Alice", "x").catch((e: unknown) => e);
    expect((err as AuthError).code).toBe("NETWORK");
  });

  it("logout は状態と localStorage を消す", async () => {
    mockFetch(200, { token: "tok", userId: "Alice" });
    const store = useAuthStore();
    await store.login("Alice", "secret-pass");
    store.logout();
    expect(store.isLoggedIn).toBe(false);
    expect(localStorage.getItem("game_username")).toBeNull();
    expect(localStorage.getItem("game_token")).toBeNull();
  });

  it("localStorage に保存済みならログイン状態から始まる", () => {
    localStorage.setItem("game_username", "Alice");
    localStorage.setItem("game_token", "tok");
    const store = useAuthStore();
    expect(store.isLoggedIn).toBe(true);
  });

  it("loginAsGuest は /auth/guest にリクエストを送り、ゲスト状態と表示名を保持する", async () => {
    const fetchMock = mockFetch(201, {
      token: "guest-tok",
      userId: "guest_1234567890ab",
      displayName: "GuestNinja",
    });
    const store = useAuthStore();
    await store.loginAsGuest("GuestNinja");

    expect(fetchMock).toHaveBeenCalledWith(
      `${API_BASE_URL}/auth/guest`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ displayName: "GuestNinja" }),
      }),
    );
    expect(store.isLoggedIn).toBe(true);
    expect(store.isGuest).toBe(true);
    expect(store.username).toBe("guest_1234567890ab");
    expect(store.displayName).toBe("GuestNinja");
    expect(store.effectiveDisplayName).toBe("GuestNinja");
    expect(localStorage.getItem("game_display_name")).toBe("GuestNinja");
    expect(localStorage.getItem("game_is_guest")).toBe("true");
  });

  it("updateDisplayName は /auth/guest に PATCH を送り、表示名と新トークンを更新する", async () => {
    mockFetch(201, {
      token: "guest-tok-1",
      userId: "guest_1234567890ab",
      displayName: "GuestOld",
    });
    const store = useAuthStore();
    await store.loginAsGuest("GuestOld");

    const patchMock = mockFetch(200, {
      token: "guest-tok-2",
      userId: "guest_1234567890ab",
      displayName: "GuestNew",
    });
    await store.updateDisplayName("GuestNew");

    expect(patchMock).toHaveBeenCalledWith(
      `${API_BASE_URL}/auth/guest`,
      expect.objectContaining({
        method: "PATCH",
        headers: expect.objectContaining({
          Authorization: "Bearer guest-tok-1",
        }),
        body: JSON.stringify({ displayName: "GuestNew" }),
      }),
    );
    expect(store.displayName).toBe("GuestNew");
    expect(store.token).toBe("guest-tok-2");
    expect(localStorage.getItem("game_display_name")).toBe("GuestNew");
  });
});
