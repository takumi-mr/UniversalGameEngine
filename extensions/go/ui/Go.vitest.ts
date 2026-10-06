// extensions/go/ui/Go.vitest.ts
// 囲碁の画面の配線を検証する: 盤は 19 路、打てる点を押すと PLACE を送る（石のある点は送らない）、パス、
// 白は白の側から見る、観戦者は何も送らない、ヒントの点を光らせる。
import { describe, it, expect, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { GoRuleset, type GoAction, type GoState } from "@engine/ext-go/rules/GoRuleset";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import { messagesFor } from "@/i18n";
import Go from "@engine/ext-go/ui/Go.vue";

// 盤は 3D（WebGL）なので、交点（data-index）を DOM で並べる代役に差し替える
vi.mock("@engine/ext-go/ui/GoBoard3D.vue", async () => ({
  default: (await import("@engine/ext-go/ui/testing/GoBoard3DStub")).GoBoard3DStub,
}));

function state(): GoState {
  const s = GoRuleset.getInitialState({}, new MersenneTwisterRNG(1));
  s.status = "PLAYING";
  s.players = { "1": "black", "-1": "white" };
  s.activePlayers = ["black"];
  return s;
}

const mounted: { unmount(): void }[] = [];
const mountAs = (s: GoState, me: string | undefined = "black", hint?: GoAction) => {
  const w = mount(Go, {
    attachTo: document.body,
    props: { state: s, myPlayerId: me, hint },
    global: {
      plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
    },
  });
  mounted.push(w);
  return w;
};
const sent = (w: ReturnType<typeof mountAs>) =>
  (w.emitted("action") ?? []).map(([a]) => a as GoAction);
const point = (w: ReturnType<typeof mountAs>, i: number) => w.get(`[data-index="${i}"]`);

afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount());
  document.body.innerHTML = "";
});

describe("Go.vue", () => {
  it("盤は 19 路。打てる点を押すと PLACE を送り、石のある点は送らない", async () => {
    const s = state();
    s.board[0] = -1;
    const w = mountAs(s);
    expect(w.findAll("[data-index]")).toHaveLength(361);
    await point(w, 0).trigger("click");
    expect(sent(w)).toEqual([]);
    await point(w, 180).trigger("click");
    expect(sent(w)).toEqual([{ type: "PLACE", index: 180, playerId: "black" }]);
  });

  it("パスを送る", async () => {
    const w = mountAs(state());
    await w.get('[data-test="pass"]').trigger("click");
    expect(sent(w)).toEqual([{ type: "PASS", playerId: "black" }]);
  });

  it("白は白の側から見る。観戦者は何も送らない", async () => {
    const white = mountAs(state(), "white");
    expect(white.findComponent({ name: "GoBoard3DStub" }).props("viewer")).toBe(-1);
    const w = mountAs(state(), "someone");
    await point(w, 180).trigger("click");
    expect(sent(w)).toEqual([]);
  });

  it("ヒントの点を光らせる", () => {
    const w = mountAs(state(), "black", { type: "PLACE", index: 72, playerId: "black" });
    expect(point(w, 72).classes()).toContain("hint");
  });
});
