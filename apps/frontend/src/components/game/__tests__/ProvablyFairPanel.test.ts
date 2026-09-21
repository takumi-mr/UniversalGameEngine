// apps/frontend/src/components/game/__tests__/ProvablyFairPanel.test.ts
//
// prngConfig（serverSeedHash / clientSeed / contributions）の表示と、
// 終局後に /replays/:gameId から finalServerSeed を取得してブラウザ上で検証する挙動を確認する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import ProvablyFairPanel from "@/components/game/ProvablyFairPanel.vue";
import i18n from "@/i18n";
import { sha256 } from "@engine/shared/utils/crypto";
import type { BaseGameState } from "@engine/shared/GameRules";

function mountPanel(state: BaseGameState) {
  return mount(ProvablyFairPanel, {
    props: { state, roomId: "room1", authToken: "tok" },
    global: { plugins: [i18n] },
  });
}

const baseState = (overrides: Partial<BaseGameState> = {}): BaseGameState => ({
  status: "PLAYING",
  ...overrides,
});

describe("ProvablyFairPanel", () => {
  beforeEach(() => {
    (i18n.global.locale as unknown as { value: string }).value = "en";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("prngConfig が無ければ何も表示しない", () => {
    const wrapper = mountPanel(baseState());
    expect(wrapper.find(".pf-panel").exists()).toBe(false);
  });

  it("serverSeedHash と clientSeed を表示する", () => {
    const wrapper = mountPanel(
      baseState({
        prngConfig: {
          serverSeedHash: "abcdef1234567890",
          clientSeed: "combinedseed1234",
          nonce: 0,
        },
      }),
    );
    expect(wrapper.text()).toContain("Server seed hash");
    expect(wrapper.text()).toContain("Combined client seed");
  });

  it("clientSeed が未確定（空文字列）ならプレースホルダーを出す", () => {
    const wrapper = mountPanel(
      baseState({ prngConfig: { serverSeedHash: "hash", clientSeed: "", nonce: 0 } }),
    );
    expect(wrapper.text()).toContain("Not finalized yet");
  });

  it("contributions を一覧表示する", () => {
    const wrapper = mountPanel(
      baseState({
        prngConfig: {
          serverSeedHash: "hash",
          clientSeed: "combined",
          nonce: 0,
          contributions: { alice: "seed-a", bob: "seed-b" },
        },
      }),
    );
    expect(wrapper.text()).toContain("alice");
    expect(wrapper.text()).toContain("bob");
  });

  it("貢献者がいなければその旨を表示する", () => {
    const wrapper = mountPanel(
      baseState({ prngConfig: { serverSeedHash: "hash", clientSeed: "combined", nonce: 0 } }),
    );
    expect(wrapper.text()).toContain("No player submitted a seed");
  });

  it("FINISHED後にreplayを取得し、ハッシュが一致すれば検証成功と表示する", async () => {
    const serverSeed = "real-server-seed";
    const serverSeedHash = sha256(serverSeed);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ serverSeedHash, finalServerSeed: serverSeed, clientSeed: "combined" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const wrapper = mountPanel(
      baseState({
        status: "FINISHED",
        prngConfig: { serverSeedHash, clientSeed: "combined", nonce: 0 },
      }),
    );
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/replays/room1"),
      expect.objectContaining({ headers: { Authorization: "Bearer tok" } }),
    );
    expect(wrapper.find('[data-testid="pf-verify-result"]').text()).toContain("Verified");
  });

  it("ハッシュが一致しなければ検証失敗と表示する", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        serverSeedHash: "expected-hash",
        finalServerSeed: "wrong-seed",
        clientSeed: "combined",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const wrapper = mountPanel(
      baseState({
        status: "FINISHED",
        prngConfig: { serverSeedHash: "expected-hash", clientSeed: "combined", nonce: 0 },
      }),
    );
    await flushPromises();

    expect(wrapper.find('[data-testid="pf-verify-result"]').text()).toContain("Mismatch");
  });
});
