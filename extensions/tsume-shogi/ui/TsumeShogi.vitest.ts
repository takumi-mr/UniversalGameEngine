// extensions/tsume-shogi/ui/TsumeShogi.vitest.ts
// 画面の配線を検証する: 問題を選ぶ画面 → SELECT_STAGE、持ち駒 → マスで DROP、盤の駒 → マスで MOVE、
// 王手でない手は送らずに知らせる、成・不成を選ぶ、1 手戻す・やり直す・ヒント、ヒントのマスを光らせる、
// 棋譜、解けたら星と次へ、観戦者は何も送らない。
import { describe, it, expect, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import {
  createTsumeShogiRuleset,
  type TsumeAction,
  type TsumeState,
} from "@engine/ext-tsume-shogi/rules/TsumeShogiRuleset";
import { GI, KI, OU, emptyHand } from "@engine/ext-tsume-shogi/rules/board";
import { TSUME_CATALOG } from "@engine/ext-tsume-shogi/puzzles/catalog";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import { messagesFor } from "@/i18n";
import TsumeShogi from "@engine/ext-tsume-shogi/ui/TsumeShogi.vue";

// 盤は 3D（WebGL）なので、マス（data-index）と持ち駒（data-hand）を DOM で並べる代役に差し替える
vi.mock("@engine/ext-shogi/ui/ShogiBoard3D.vue", async () => ({
  default: (await import("@engine/ext-shogi/ui/testing/ShogiBoard3DStub")).ShogiBoard3DStub,
}));

const ruleset = createTsumeShogiRuleset(TSUME_CATALOG);

function state(stageId?: string): TsumeState {
  const s = ruleset.getInitialState(stageId ? { stageId } : {}, new MersenneTwisterRNG(1));
  s.status = "PLAYING";
  s.players = { "1": "me" };
  s.activePlayers = ["me"];
  return s;
}

const mounted: { unmount(): void }[] = [];
const mountAs = (s: TsumeState, me: string | undefined = "me", hint?: TsumeAction) => {
  const w = mount(TsumeShogi, {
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
  (w.emitted("action") ?? []).map(([a]) => a as TsumeAction);

afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount());
  localStorage.clear();
  document.body.innerHTML = "";
});

// intro-1: 1 一（index 8）に玉、1 三（index 26）に歩、持ち駒は金。1 二（index 17）に金を打つと詰み

describe("TsumeShogi.vue", () => {
  it("問題を選ぶ画面: 難易度ごとに番号とおまかせが並び、押すと SELECT_STAGE", async () => {
    const w = mountAs(state());
    expect(w.findAll("[data-tier]").map((t) => t.attributes("data-tier"))).toEqual(
      TSUME_CATALOG.tiers.map((t) => t.id),
    );
    await w.get('[data-stage="intro-1"]').trigger("click");
    await w.get('[data-stage="random:mate3"]').trigger("click");
    expect(sent(w)).toEqual([
      { type: "SELECT_STAGE", stageId: "intro-1", playerId: "me" },
      { type: "SELECT_STAGE", stageId: "random:mate3", playerId: "me" },
    ]);
  });

  it("持ち駒を押してからマスを押すと打つ。王手でない手は送らずに知らせる", async () => {
    const w = mountAs(state("intro-1"));
    expect(w.get('[data-index="8"]').text()).toBe("玉");
    expect(w.get('[data-index="8"] .piece').classes()).toContain("gote");
    await w.get(`[data-hand="${KI}"]`).trigger("click");
    // 金を打てるマスに印が付く
    expect(w.get('[data-index="17"]').classes()).toContain("target");
    // 5 五は王手にならない
    await w.get('[data-index="40"]').trigger("click");
    expect(w.get('[data-test="notice"]').text()).toContain("王手");
    expect(sent(w)).toEqual([]);
    await w.get(`[data-hand="${KI}"]`).trigger("click");
    await w.get('[data-index="17"]').trigger("click");
    expect(sent(w)).toEqual([{ type: "DROP", piece: KI, to: 17, playerId: "me" }]);
  });

  it("成っても成らなくても王手なら選んでもらう", async () => {
    const s = state("intro-1");
    s.board = Array<number>(81).fill(0);
    s.board[8] = -OU;
    s.board[25] = GI; // 2 三の銀 → 1 二へ
    s.hands = { 1: emptyHand(), "-1": s.hands[-1] };
    const w = mountAs(s);
    await w.get('[data-index="25"]').trigger("click");
    await w.get('[data-index="17"]').trigger("click");
    expect(w.find('[data-test="promote"]').exists()).toBe(true);
    await w.get('[data-test="promote-no"]').trigger("click");
    expect(sent(w)).toEqual([{ type: "MOVE", from: 25, to: 17, promote: false, playerId: "me" }]);
  });

  it("ボタン: 1 手戻す・やり直す・ヒント。棋譜を日本語で出す", async () => {
    const stage = TSUME_CATALOG.stages.find((st) => st.tier === "mate3")!;
    let s = state(stage.id);
    s = ruleset.reduce(
      s,
      { ...ruleset.getLegalActions(s, "me").find((a) => a.type === "MOVE" || a.type === "DROP")! },
      new MersenneTwisterRNG(1),
    );
    const w = mountAs(s);
    expect(w.findAll('[data-test="kifu"] li')).toHaveLength(2);
    expect(w.get('[data-test="kifu"] li').text()).toMatch(/^▲/);
    await w.get('[data-test="undo"]').trigger("click");
    await w.get('[data-test="reset"]').trigger("click");
    await w.get('[data-test="hint"]').trigger("click");
    expect(sent(w).map((a) => a.type)).toEqual(["UNDO", "RESET", "HINT"]);
  });

  it("ヒントの手（打つ駒と行き先）を光らせる。ヘルプの図解の hint も", () => {
    const s = state("intro-1");
    s.hint = { move: "G*1b" };
    const w = mountAs(s);
    expect(w.get('[data-index="17"]').classes()).toContain("hint");
    expect(w.get(`[data-hand="${KI}"]`).classes()).toContain("hint");
    const help = mountAs(state("intro-1"), "me", { type: "DROP", piece: KI, to: 17 });
    expect(help.get('[data-index="17"]').classes()).toContain("hint");
  });

  it("詰んだら星を出し、次の問題へで次を選ぶ", async () => {
    const s = ruleset.reduce(
      state("intro-1"),
      { type: "DROP", piece: KI, to: 17, playerId: "me" },
      new MersenneTwisterRNG(1),
    );
    expect(s.solved).toBe(true);
    const w = mountAs(s);
    expect(w.findAll('[data-test="solved"] .stars .on')).toHaveLength(3);
    await w.get('[data-test="next"]').trigger("click");
    expect(sent(w)).toEqual([
      { type: "SELECT_STAGE", stageId: TSUME_CATALOG.stages[1]!.id, playerId: "me" },
    ]);
  });

  it("観戦者は何も送らない", async () => {
    const w = mountAs(state("intro-1"), "someone");
    await w.get(`[data-hand="${KI}"]`).trigger("click");
    await w.get('[data-index="17"]').trigger("click");
    expect(sent(w)).toEqual([]);
  });
});
