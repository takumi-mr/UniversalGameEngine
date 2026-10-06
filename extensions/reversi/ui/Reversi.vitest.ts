// extensions/reversi/ui/Reversi.vitest.ts
// リバーシの画面の配線を検証する: 置けるマスを出し、押すと PLACE_PIECE を送る（置けないマスは送らない）、
// 白は白の側から見る、観戦者は何も送らない、ヒントのマスを光らせる。
import { describe, it, expect, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import {
  ReversiRuleset,
  type ReversiAction,
  type ReversiState,
} from "@engine/ext-reversi/rules/ReversiRuleset";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import { messagesFor } from "@/i18n";
import Reversi from "@engine/ext-reversi/ui/Reversi.vue";

// 盤は 3D（WebGL）なので、マス（data-x / data-y）を DOM で並べる代役に差し替える
vi.mock("@engine/ext-reversi/ui/ReversiBoard3D.vue", async () => ({
  default: (await import("@engine/ext-reversi/ui/testing/ReversiBoard3DStub")).ReversiBoard3DStub,
}));

function state(): ReversiState {
  const s = ReversiRuleset.getInitialState({}, new MersenneTwisterRNG(1));
  s.status = "PLAYING";
  s.players = { 1: "black", [-1]: "white" };
  s.activePlayers = ["black"];
  return s;
}

const mounted: { unmount(): void }[] = [];
const mountAs = (s: ReversiState, me: string | undefined = "black", hint?: ReversiAction) => {
  const w = mount(Reversi, {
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
  (w.emitted("action") ?? []).map(([a]) => a as ReversiAction);
const cell = (w: ReturnType<typeof mountAs>, x: number, y: number) =>
  w.get(`[data-x="${x}"][data-y="${y}"]`);

afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount());
  document.body.innerHTML = "";
});

describe("Reversi.vue", () => {
  it("置けるマスを出し、押すと PLACE_PIECE を送る（置けないマスは送らない）", async () => {
    const s = state();
    const legal = ReversiRuleset.getLegalActions(s, "black");
    const w = mountAs(s);
    expect(w.findAll(".target")).toHaveLength(legal.length);
    await cell(w, 0, 0).trigger("click");
    expect(sent(w)).toEqual([]);
    const { x, y } = legal[0]!;
    await cell(w, x!, y!).trigger("click");
    expect(sent(w)).toEqual([{ type: "PLACE_PIECE", x, y, color: 1, playerId: "black" }]);
  });

  it("白は白の側から見る。観戦者は何も送らない", async () => {
    const white = mountAs(state(), "white");
    expect(white.findComponent({ name: "ReversiBoard3DStub" }).props("viewer")).toBe(-1);
    const s = state();
    const { x, y } = ReversiRuleset.getLegalActions(s, "black")[0]!;
    const w = mountAs(s, "someone");
    await cell(w, x!, y!).trigger("click");
    expect(sent(w)).toEqual([]);
  });

  it("ヒントのマスを光らせる", () => {
    const w = mountAs(state(), "black", { type: "PLACE_PIECE", x: 2, y: 3, playerId: "black" });
    expect(cell(w, 2, 3).classes()).toContain("hint");
  });
});
