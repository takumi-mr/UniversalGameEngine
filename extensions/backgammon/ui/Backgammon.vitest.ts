// extensions/backgammon/ui/Backgammon.vitest.ts
// 画面の配線を検証する: 自分から見たポイント番号での表示（黒は盤を回す）、駒を選んで行き先を押すと MOVE、
// 振るボタンで ROLL、バーからの入り直し、ベアオフの置き場、観戦者は何も送らない。
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import {
  BackgammonRuleset,
  CHECKERS,
  WHITE,
  initialPoints,
  type BackgammonState,
  type Side,
} from "@engine/ext-backgammon/rules/BackgammonRuleset";
import { messagesFor } from "@/i18n";
import Backgammon from "@engine/ext-backgammon/ui/Backgammon.vue";

const [W, B] = ["white", "black"];

function position(
  opts: {
    turn?: Side;
    remaining?: number[];
    layout?: Record<number, number>;
    bar?: [number, number];
  } = {},
): BackgammonState {
  const state = BackgammonRuleset.getInitialState();
  if (opts.layout) {
    state.points = new Array<number>(24).fill(0);
    for (const [i, n] of Object.entries(opts.layout)) state.points[Number(i)] = n;
  } else {
    state.points = initialPoints();
  }
  state.bar = { 1: opts.bar?.[0] ?? 0, "-1": opts.bar?.[1] ?? 0 };
  const onBoard = (side: Side) =>
    state.points.reduce((sum, v) => sum + (v * side > 0 ? Math.abs(v) : 0), 0);
  state.off = {
    1: CHECKERS - onBoard(1) - state.bar[1],
    "-1": CHECKERS - onBoard(-1) - state.bar[-1],
  };
  state.status = "PLAYING";
  state.players = { 1: W, "-1": B };
  state.turn = opts.turn ?? WHITE;
  state.activePlayers = [state.turn === WHITE ? W : B];
  state.phase = opts.remaining ? "MOVE" : "ROLL";
  state.remaining = opts.remaining ?? [];
  state.dice = state.remaining.slice();
  state.diceBy = state.turn;
  return state;
}

const mountAs = (state: BackgammonState, me?: string) =>
  mount(Backgammon, {
    props: { state, myPlayerId: me },
    global: {
      plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
    },
  });

describe("Backgammon.vue", () => {
  it("白から見ると 6 のポイントに自分の駒が 5 個、24 のポイントに 2 個", () => {
    const wrapper = mountAs(position(), W);
    expect(wrapper.findAll("[data-test=pip-6] .checker.white")).toHaveLength(5);
    expect(wrapper.findAll("[data-test=pip-24] .checker.white")).toHaveLength(2);
    expect(wrapper.findAll("[data-test=pip-1] .checker.black")).toHaveLength(2);
  });

  it("黒から見ると盤を回して、自分の駒（黒）が同じ位置に来る", () => {
    const wrapper = mountAs(position({ turn: -1 }), B);
    expect(wrapper.findAll("[data-test=pip-6] .checker.black")).toHaveLength(5);
    expect(wrapper.findAll("[data-test=pip-24] .checker.black")).toHaveLength(2);
  });

  it("振るボタンで ROLL を送る", async () => {
    const wrapper = mountAs(position(), W);
    await wrapper.find("[data-test=roll]").trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "ROLL", playerId: W }]]);
  });

  it("駒を選ぶと行き先が光り、行き先を押すと MOVE を送る", async () => {
    const wrapper = mountAs(position({ remaining: [3, 1] }), W);
    expect(wrapper.find("[data-test=roll]").exists()).toBe(false);
    await wrapper.find("[data-test=pip-8]").trigger("click");
    expect(wrapper.find("[data-test=pip-5]").classes()).toContain("target");
    expect(wrapper.find("[data-test=pip-7]").classes()).toContain("target");
    await wrapper.find("[data-test=pip-5]").trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "MOVE", from: 7, die: 3, playerId: W }]]);
  });

  it("バーに駒があれば、選ばなくてもバーからの行き先が光る", async () => {
    const wrapper = mountAs(
      position({ remaining: [5, 2], layout: { 12: 5, 0: -2, 18: -4, 19: -4 }, bar: [1, 0] }),
      W,
    );
    expect(wrapper.find("[data-test=pip-23]").classes()).toContain("target");
    expect(wrapper.find("[data-test=pip-20]").classes()).not.toContain("target");
    await wrapper.find("[data-test=pip-23]").trigger("click");
    expect(wrapper.emitted("action")).toEqual([
      [{ type: "MOVE", from: "bar", die: 2, playerId: W }],
    ]);
  });

  it("ベアオフは置き場を押す（同じ行き先なら小さい目を使う）", async () => {
    const wrapper = mountAs(position({ remaining: [6, 5], layout: { 4: 1, 2: 1, 20: -15 } }), W);
    await wrapper.find("[data-test=pip-5]").trigger("click");
    expect(wrapper.find("[data-test=tray-bottom]").classes()).toContain("target");
    await wrapper.find("[data-test=tray-bottom]").trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "MOVE", from: 4, die: 5, playerId: W }]]);
  });

  it("振る前ならダブルを申し込め、真ん中のキューブは 64 の面を見せる", async () => {
    const wrapper = mountAs(position(), W);
    expect(wrapper.find("[data-test=cube]").text()).toBe("64");
    expect(wrapper.find(".cube-slot").classes()).toContain("center");
    await wrapper.find("[data-test=double]").trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "DOUBLE", playerId: W }]]);
  });

  it("申し込まれた側にテイク / パスが出て、申し込んだ側は待つだけ", async () => {
    const offered = { ...position(), phase: "DOUBLE" as const, activePlayers: [B] };
    const black = mountAs(offered, B);
    await black.find("[data-test=take]").trigger("click");
    await black.find("[data-test=drop]").trigger("click");
    expect(black.emitted("action")).toEqual([
      [{ type: "TAKE", playerId: B }],
      [{ type: "DROP", playerId: B }],
    ]);
    const white = mountAs(offered, W);
    expect(white.find("[data-test=take]").exists()).toBe(false);
    expect(white.find("[data-test=roll]").exists()).toBe(false);
  });

  it("キューブは持ち主の側に置かれ、相手はダブルできない", () => {
    const state = { ...position(), cube: { value: 4, owner: -1 as Side } };
    const wrapper = mountAs(state, W);
    expect(wrapper.find("[data-test=cube]").text()).toBe("4");
    expect(wrapper.find(".cube-slot").classes()).toContain("top");
    expect(wrapper.find("[data-test=double]").exists()).toBe(false);
  });

  it("キューブを使わない部屋ではキューブもダブルのボタンも出ない", () => {
    const wrapper = mountAs({ ...position(), cubeEnabled: false }, W);
    expect(wrapper.find("[data-test=cube]").exists()).toBe(false);
    expect(wrapper.find("[data-test=double]").exists()).toBe(false);
  });

  it("観戦者は何も送らない", async () => {
    const wrapper = mountAs(position({ remaining: [3, 1] }), "SPECTATOR");
    await wrapper.find("[data-test=pip-8]").trigger("click");
    await wrapper.find("[data-test=pip-5]").trigger("click");
    expect(wrapper.emitted("action")).toBeUndefined();
  });
});
