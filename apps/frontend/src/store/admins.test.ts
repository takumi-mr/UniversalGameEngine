import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { AdminApiError, useAdminsStore, type AdminView } from "@/store/admins";
import { API_BASE_URL } from "@/config";

const admin = (over: Partial<AdminView> = {}): AdminView => ({
  username: "root",
  source: "env",
  grantedBy: null,
  grantedAt: null,
  registered: true,
  ...over,
});

/** fetch のモック。呼び出しごとの応答を順に返す */
const mockFetch = (...responses: { status: number; body: unknown }[]) => {
  const queue = [...responses];
  const fn = vi.fn(async () => {
    const next = queue.shift() ?? { status: 500, body: {} };
    return { ok: next.status < 300, status: next.status, json: async () => next.body };
  });
  vi.stubGlobal("fetch", fn);
  return fn;
};

describe("useAdminsStore", () => {
  beforeEach(() => {
    localStorage.setItem("game_token", "tok");
    localStorage.setItem("game_username", "root");
    setActivePinia(createPinia());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("任命・解除のあとに一覧を読み直す", async () => {
    const granted = admin({ username: "alice", source: "granted", grantedBy: "root" });
    const fetchMock = mockFetch(
      { status: 201, body: { admin: granted } },
      { status: 200, body: { admins: [admin(), granted] } },
      { status: 204, body: null },
      { status: 200, body: { admins: [admin()] } },
    );
    const store = useAdminsStore();
    expect((await store.grant("alice")).username).toBe("alice");
    expect(store.admins).toHaveLength(2);
    await store.revoke("alice");
    expect(store.admins).toEqual([admin()]);

    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map((c) => [c[0], c[1].method])).toEqual([
      [`${API_BASE_URL}/admins`, "POST"],
      [`${API_BASE_URL}/admins`, undefined],
      [`${API_BASE_URL}/admins/alice`, "DELETE"],
      [`${API_BASE_URL}/admins`, undefined],
    ]);
    expect(JSON.parse(String(calls[0]![1].body))).toEqual({ username: "alice" });
    expect((calls[0]![1].headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("エラーはサーバーの code を持つ AdminApiError になる", async () => {
    mockFetch({ status: 404, body: { error: "User not found", code: "USER_NOT_FOUND" } });
    const err = await useAdminsStore()
      .grant("nobody")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AdminApiError);
    expect(err).toMatchObject({ code: "USER_NOT_FOUND", status: 404 });
  });
});
