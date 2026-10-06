// extensions/chess/ui/Chess.vitest.ts
// チェスの画面の配線を検証する: 駒を選ぶと行けるマスが出て MOVE、昇格は駒種を選ばせる、
// 黒は黒の側から見る、観戦者は何も送らない。
import { describe, it, expect, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import {
  ChessRuleset,
  type ChessAction,
  type ChessState,
} from "@engine/ext-chess/rules/ChessRuleset";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import { messagesFor } from "@/i18n";
import Chess from "@engine/ext-chess/ui/Chess.vue";

// 盤は 3D（WebGL）なので、マス（data-index）を DOM で並べる代役に差し替える
vi.mock("@engine/ext-chess/ui/ChessBoard3D.vue", async () => ({
  default: (await import("@engine/ext-chess/ui/testing/ChessBoard3DStub")).ChessBoard3DStub,
}));

/** マスの index（a8 = 0、h1 = 63） */
const sq = (file: string, rank: number) => (8 - rank) * 8 + (file.charCodeAt(0) - 97);

function state(pieces?: Record<number, number>): ChessState {
  const s = ChessRuleset.getInitialState({}, new MersenneTwisterRNG(1));
  s.status = "PLAYING";
  s.players = { "1": "white", "-1": "black" };
  s.activePlayers = ["white"];
  if (pieces) {
    s.board = new Array(64).fill(0);
    for (const [i, v] of Object.entries(pieces)) s.board[Number(i)] = v;
    s.castling = { wK: false, wQ: false, bK: false, bQ: false };
  }
  return s;
}

const mounted: { unmount(): void }[] = [];
const mountAs = (s: ChessState, me: string | undefined = "white") => {
  const w = mount(Chess, {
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
  (w.emitted("action") ?? []).map(([a]) => a as ChessAction);
const cell = (w: ReturnType<typeof mountAs>, i: number) => w.get(`[data-index="${i}"]`);

afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount());
  document.body.innerHTML = "";
});

describe("Chess.vue", () => {
  it("駒を選ぶと行けるマスが出て、そこを押すと MOVE を送る", async () => {
    const w = mountAs(state());
    await cell(w, sq("e", 2)).trigger("click");
    expect(cell(w, sq("e", 2)).classes()).toContain("selected");
    const targets = w.findAll(".target").map((c) => Number(c.attributes("data-index")));
    expect(targets.sort((a, b) => a - b)).toEqual([sq("e", 4), sq("e", 3)]);
    await cell(w, sq("e", 4)).trigger("click");
    expect(sent(w)).toHaveLength(1);
    expect(sent(w)[0]).toMatchObject({ type: "MOVE", from: sq("e", 2), to: sq("e", 4) });
    expect(sent(w)[0]!.playerId).toBe("white");
  });

  it("昇格は駒種を選ばせる", async () => {
    const w = mountAs(state({ [sq("a", 7)]: 1, [sq("e", 1)]: 6, [sq("h", 6)]: -6 }));
    await cell(w, sq("a", 7)).trigger("click");
    await cell(w, sq("a", 8)).trigger("click");
    expect(sent(w)).toEqual([]);
    await w.get('[data-promotion="2"]').trigger("click");
    expect(sent(w)[0]).toMatchObject({
      type: "MOVE",
      from: sq("a", 7),
      to: sq("a", 8),
      promotion: 2,
    });
  });

  it("黒は黒の側から見る。観戦者は白の側から見て、何も送らない", async () => {
    const black = mountAs(state(), "black");
    expect(black.findComponent({ name: "ChessBoard3DStub" }).props("viewer")).toBe(-1);
    const w = mountAs(state(), "someone");
    expect(w.findComponent({ name: "ChessBoard3DStub" }).props("viewer")).toBe(1);
    await cell(w, sq("e", 2)).trigger("click");
    await cell(w, sq("e", 4)).trigger("click");
    expect(sent(w)).toEqual([]);
  });
});
