import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { BotApiError, botSlotValue, isBotSlot, useBotStore, type BotView } from "@/store/bots";
import { API_BASE_URL } from "@/config";

const bot = (over: Partial<BotView> = {}): BotView => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Shogi-kun",
  ownerUserId: "alice",
  gameTypes: ["shogi"],
  visibility: "private",
  online: false,
  evaluator: false,
  mine: true,
  createdAt: "2026-01-01T00:00:00.000Z",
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

describe("useBotStore", () => {
  beforeEach(() => {
    localStorage.setItem("game_token", "tok");
    localStorage.setItem("game_username", "alice");
    setActivePinia(createPinia());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("要求には Authorization を付け、fetchMine / fetchAvailable / fetchPlayableGameTypes が状態を埋める", async () => {
    const fetchMock = mockFetch(
      { status: 200, body: { bots: [bot()] } },
      { status: 200, body: { bots: [bot({ online: true })] } },
      { status: 200, body: { gameTypes: ["reversi", "shogi"] } },
    );
    const store = useBotStore();
    await store.fetchMine();
    await store.fetchAvailable("shogi");
    await store.fetchPlayableGameTypes();

    expect(store.mine).toHaveLength(1);
    expect(store.available[0]!.online).toBe(true);
    expect(store.playableGameTypes).toEqual(["reversi", "shogi"]);
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map((c) => c[0])).toEqual([
      `${API_BASE_URL}/bots/mine`,
      `${API_BASE_URL}/bots?gameType=shogi`,
      `${API_BASE_URL}/bots/game-types`,
    ]);
    expect((calls[0]![1].headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("register は POST し、トークンとボットを返して mine に足す", async () => {
    const fetchMock = mockFetch({ status: 201, body: { bot: bot(), token: "ugeb_x" } });
    const store = useBotStore();
    const result = await store.register({
      name: "Shogi-kun",
      gameTypes: ["shogi"],
      visibility: "private",
    });
    expect(result.token).toBe("ugeb_x");
    expect(store.mine).toHaveLength(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      name: "Shogi-kun",
      gameTypes: ["shogi"],
      visibility: "private",
    });
  });

  it("update / rotateToken / remove", async () => {
    const store = useBotStore();
    store.mine = [bot()];
    mockFetch(
      { status: 200, body: bot({ visibility: "public" }) },
      { status: 200, body: { token: "ugeb_new" } },
      { status: 200, body: { success: true } },
    );
    const updated = await store.update(bot().id, { visibility: "public" });
    expect(updated.visibility).toBe("public");
    expect(store.mine[0]!.visibility).toBe("public");
    expect(await store.rotateToken(bot().id)).toBe("ugeb_new");
    await store.remove(bot().id);
    expect(store.mine).toEqual([]);
  });

  it("失敗時はサーバーの code を持つ BotApiError、接続失敗は NETWORK", async () => {
    mockFetch({ status: 409, body: { error: "limit", code: "BOT_LIMIT_REACHED" } });
    const store = useBotStore();
    const err = await store
      .register({ name: "x", gameTypes: ["shogi"], visibility: "private" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BotApiError);
    expect((err as BotApiError).code).toBe("BOT_LIMIT_REACHED");
    expect((err as BotApiError).status).toBe(409);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    const net = await store.fetchMine().catch((e: unknown) => e);
    expect((net as BotApiError).code).toBe("NETWORK");
    expect(store.loading).toBe(false);
  });

  it("botSlotValue / isBotSlot", () => {
    expect(botSlotValue("abc")).toBe("bot:abc");
    expect(isBotSlot("bot:abc")).toBe(true);
    expect(isBotSlot("grpc_bot")).toBe(false);
  });
});
