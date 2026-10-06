// extensions/shogi/ui/Shogi.vitest.ts
// 将棋の画面の配線を検証する: 盤の駒を選ぶと行けるマスが出て MOVE、持ち駒を選ぶと打てるマスが出て DROP、
// 成る・成らないの両方が指せるときは選ばせる、後手は後手側から見る、観戦者は何も送らない。
import { describe, it, expect, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import {
  ShogiRuleset,
  type ShogiAction,
  type ShogiState,
} from "@engine/ext-shogi/rules/ShogiRuleset";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import { messagesFor } from "@/i18n";
import Shogi from "@engine/ext-shogi/ui/Shogi.vue";

// 盤は 3D（WebGL）なので、マス（data-index）と持ち駒（data-hand）を DOM で並べる代役に差し替える
vi.mock("@engine/ext-shogi/ui/ShogiBoard3D.vue", async () => ({
  default: (await import("@engine/ext-shogi/ui/testing/ShogiBoard3DStub")).ShogiBoard3DStub,
}));

const I = (x: number, y: number) => y * 9 + x;

function state(pieces?: Record<number, number>, hand: Record<number, number> = {}): ShogiState {
  const s = ShogiRuleset.getInitialState({}, new MersenneTwisterRNG(1));
  s.status = "PLAYING";
  s.players = { "1": "sente", "-1": "gote" };
  s.activePlayers = ["sente"];
  s.turn = 1;
  if (pieces) {
    s.board = new Array(81).fill(0);
    for (const [i, v] of Object.entries(pieces)) s.board[Number(i)] = v;
    s.hands = { 1: hand, "-1": {} };
  }
  return s;
}

const mounted: { unmount(): void }[] = [];
const mountAs = (s: ShogiState, me: string | undefined = "sente") => {
  const w = mount(Shogi, {
    attachTo: document.body,
    props: { state: s, myPlayerId: me },
    global: {
      plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
    },
  });
  mounted.push(w);
  return w;
};
const sent = (w: ReturnType<typeof mountAs>) =>
  (w.emitted("action") ?? []).map(([a]) => a as ShogiAction);
const board3d = (w: ReturnType<typeof mountAs>) => w.findComponent({ name: "ShogiBoard3DStub" });

afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount());
  document.body.innerHTML = "";
});

describe("Shogi.vue", () => {
  it("盤の駒を選ぶと行けるマスが出て、そこを押すと MOVE を送る", async () => {
    const w = mountAs(state());
    // 7 筋の歩（七段目）
    await w.get(`[data-index="${I(2, 6)}"]`).trigger("click");
    expect(w.get(`[data-index="${I(2, 6)}"]`).classes()).toContain("selected");
    expect(w.findAll(".target").map((c) => Number(c.attributes("data-index")))).toEqual([I(2, 5)]);
    await w.get(`[data-index="${I(2, 5)}"]`).trigger("click");
    expect(sent(w)).toEqual([
      { type: "MOVE", from: I(2, 6), to: I(2, 5), promote: false, playerId: "sente" },
    ]);
  });

  it("持ち駒を選ぶと打てるマスが出て、DROP を送る（二歩の筋には出ない）", async () => {
    const s = state({ [I(4, 0)]: -8, [I(4, 8)]: 8, [I(4, 6)]: 1 }, { 1: 1 });
    const w = mountAs(s);
    await w.get('[data-hand="1"]').trigger("click");
    const targets = w.findAll(".target").map((c) => Number(c.attributes("data-index")));
    expect(targets).toContain(I(3, 4));
    expect(targets.some((i) => i % 9 === 4)).toBe(false);
    await w.get(`[data-index="${I(3, 4)}"]`).trigger("click");
    expect(sent(w)).toEqual([{ type: "DROP", piece: 1, to: I(3, 4), playerId: "sente" }]);
  });

  it("成る・成らないの両方が指せるときは選ばせる", async () => {
    const s = state({ [I(0, 0)]: -8, [I(8, 8)]: 8, [I(4, 3)]: 4 });
    const w = mountAs(s);
    await w.get(`[data-index="${I(4, 3)}"]`).trigger("click");
    await w.get(`[data-index="${I(4, 2)}"]`).trigger("click");
    expect(sent(w)).toEqual([]);
    await w.get('[data-test="promote-yes"]').trigger("click");
    expect(sent(w)).toEqual([
      { type: "MOVE", from: I(4, 3), to: I(4, 2), promote: true, playerId: "sente" },
    ]);
  });

  it("後手は後手側から見る。観戦者は先手側から見て、何も送らない", async () => {
    expect(board3d(mountAs(state(), "gote")).props("viewer")).toBe(-1);
    const w = mountAs(state(), "someone");
    expect(board3d(w).props("viewer")).toBe(1);
    await w.get(`[data-index="${I(2, 6)}"]`).trigger("click");
    await w.get(`[data-index="${I(2, 5)}"]`).trigger("click");
    expect(sent(w)).toEqual([]);
  });
});
