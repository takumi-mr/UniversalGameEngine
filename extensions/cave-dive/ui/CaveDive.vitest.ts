// extensions/cave-dive/ui/CaveDive.vitest.ts
// 画面の配線を検証する: マスク済み状態の表示（山札の残り・他人の選択は伏せる）と、
// 残る / 逃げる / 松明ボタン → CHOOSE / TORCH の送信、選択後・観戦者・終局の表示。
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import {
  CaveDiveRuleset,
  type CaveDiveAction,
  type CaveDiveState,
} from "@engine/ext-cave-dive/rules/CaveDiveRuleset";
import { messagesFor } from "@/i18n";
import CaveDive from "@engine/ext-cave-dive/ui/CaveDive.vue";

const [A, B] = ["alice", "bob"];

function startedEngine() {
  const engine = new UniversalEngine<CaveDiveState, CaveDiveAction>(CaveDiveRuleset, {
    clientSeed: "c",
    serverSeed: "s",
  });
  engine.dispatch({ type: "JOIN", playerId: A });
  engine.dispatch({ type: "JOIN", playerId: B });
  engine.dispatch({ type: "START", playerId: A });
  return engine;
}

const mountAs = (state: CaveDiveState, me?: string) =>
  mount(CaveDive, {
    props: { state, myPlayerId: me },
    global: {
      plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
    },
  });

describe("CaveDive.vue", () => {
  it("開始直後: 1 枚目の道・探検家 2 人・残る / 逃げるボタンが出る", () => {
    const engine = startedEngine();
    const wrapper = mountAs(engine.getMaskedState(A), A);

    expect(wrapper.findAll(".path .cave-card:not(.next)")).toHaveLength(1);
    expect(wrapper.findAll(".player-card")).toHaveLength(2);
    expect(wrapper.find(".player-card.me").text()).toContain(A);
    expect(wrapper.find("[data-test=stay]").exists()).toBe(true);
    expect(wrapper.find("[data-test=leave]").exists()).toBe(true);
    // 山札 30 枚から 1 枚めくった残り
    expect(wrapper.find(".hud").text()).toContain("29");
  });

  it("残る / 逃げるボタンで CHOOSE を送る", async () => {
    const wrapper = mountAs(startedEngine().getMaskedState(A), A);
    await wrapper.find("[data-test=stay]").trigger("click");
    await wrapper.find("[data-test=leave]").trigger("click");
    expect(wrapper.emitted("action")).toEqual([
      [{ type: "CHOOSE", choice: "STAY", playerId: A }],
      [{ type: "CHOOSE", choice: "LEAVE", playerId: A }],
    ]);
  });

  it("松明ボタンで TORCH を送り、覗いたカードは本人にだけ表示される", async () => {
    const engine = startedEngine();
    const wrapper = mountAs(engine.getMaskedState(A), A);
    await wrapper.find("[data-test=torch]").trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "TORCH", playerId: A }]]);

    engine.dispatch({ type: "TORCH", playerId: A });
    const mine = mountAs(engine.getMaskedState(A), A);
    expect(mine.find("[data-test=peek-card]").exists()).toBe(true);
    expect(mine.find("[data-test=torch]").exists()).toBe(false);

    const theirs = mountAs(engine.getMaskedState(B), B);
    expect(theirs.find("[data-test=peek-card]").exists()).toBe(false);
    expect(theirs.text()).toContain("覗き見");
  });

  it("選択後は自分の選択と待ち人数を表示し、相手には「決定済み」だけが見える", () => {
    const engine = startedEngine();
    engine.dispatch({ type: "CHOOSE", playerId: A, choice: "STAY" });

    const mine = mountAs(engine.getMaskedState(A), A);
    expect(mine.find("[data-test=stay]").exists()).toBe(false);
    expect(mine.text()).toContain("「残って掘る」を選びました");
    expect(mine.text()).toContain("あと 1 人");

    const theirs = mountAs(engine.getMaskedState(B), B);
    expect(theirs.text()).toContain("決定済み");
    expect(theirs.text()).not.toContain("「残って掘る」");
  });

  it("観戦者にはボタンを出さない", () => {
    const wrapper = mountAs(startedEngine().getMaskedState("carol"), "carol");
    expect(wrapper.find("[data-test=stay]").exists()).toBe(false);
    expect(wrapper.text()).toContain("観戦中");
  });

  it("終局すると順位表を出す", () => {
    const engine = startedEngine();
    // 全員が毎回逃げれば 5 ラウンドで終わる
    for (let i = 0; i < 20 && engine.getState().status === "PLAYING"; i++) {
      for (const p of [...(engine.getState().activePlayers ?? [])]) {
        engine.dispatch({ type: "CHOOSE", playerId: p, choice: "LEAVE" });
      }
    }
    expect(engine.getState().status).toBe("FINISHED");

    const wrapper = mountAs(engine.getMaskedState(A), A);
    expect(wrapper.find(".results").exists()).toBe(true);
    expect(wrapper.findAll(".standing-row")).toHaveLength(2);
    expect(wrapper.find(".dock").exists()).toBe(false);
  });
});
