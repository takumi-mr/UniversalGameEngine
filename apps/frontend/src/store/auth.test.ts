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
});
