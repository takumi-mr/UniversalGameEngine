// extensions/werewolf/ui/Werewolf.vitest.ts
// 画面の配線を検証する: マスク済み状態の表示（自分の役職だけ・仲間の人狼・占い結果）と、
// 相手を選ぶ → 確定 / 眠る / 話し合いを終える / 棄権 の送信、死者・観戦者・終局の表示。
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import {
  WerewolfRuleset,
  type WerewolfAction,
  type WerewolfRole,
  type WerewolfState,
} from "@engine/ext-werewolf/rules/WerewolfRuleset";
import { messagesFor } from "@/i18n";
import Werewolf from "@engine/ext-werewolf/ui/Werewolf.vue";

const PLAYERS = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];

function startedEngine() {
  const engine = new UniversalEngine<WerewolfState, WerewolfAction>(WerewolfRuleset, {
    clientSeed: "c",
    serverSeed: "s",
  });
  for (const p of PLAYERS) engine.dispatch({ type: "JOIN", playerId: p });
  engine.dispatch({ type: "START", playerId: "p1", timestamp: 1 });
  return engine;
}

const playerWith = (engine: UniversalEngine<WerewolfState, WerewolfAction>, role: WerewolfRole) =>
  PLAYERS.filter((p) => engine.getState().roles[p]!.value === role);

/** 夜を全員で終える（人狼は先頭の候補を襲い、ほかは何もしない） */
function finishNight(engine: UniversalEngine<WerewolfState, WerewolfAction>) {
  for (const p of [...engine.getState().activePlayers!]) {
    const state = engine.getState();
    const role = state.roles[p]!.value;
    const [first] = WerewolfRuleset.getLegalActions(state, p);
    engine.dispatch(role === "werewolf" ? first! : { type: "PASS", playerId: p });
  }
}

const mountAs = (state: WerewolfState, me?: string) =>
  mount(Werewolf, {
    props: { state, myPlayerId: me },
    global: {
      plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
    },
  });

describe("Werewolf.vue", () => {
  it("村人: 自分の役職だけが見え、夜は「眠る」だけ", async () => {
    const engine = startedEngine();
    const [villager] = playerWith(engine, "villager");
    const wrapper = mountAs(engine.getMaskedState(villager!), villager);

    expect(wrapper.find("[data-test=phase]").text()).toBe("夜");
    expect(wrapper.find("[data-test=my-role]").text()).toContain("村人");
    // 他人の役職は一覧に出ない
    expect(wrapper.findAll(".player-card .chip.role")).toHaveLength(0);
    expect(wrapper.find("[data-test=confirm]").exists()).toBe(false);
    await wrapper.find("[data-test=pass]").trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "PASS", playerId: villager }]]);
  });

  it("人狼: 仲間が分かり、仲間は選べず、相手を選んで確定すると NIGHT_ACTION を送る", async () => {
    const engine = startedEngine();
    const [wolf, ally] = playerWith(engine, "werewolf");
    const [target] = playerWith(engine, "villager");
    const wrapper = mountAs(engine.getMaskedState(wolf!), wolf);

    expect(wrapper.find("[data-test=notes]").text()).toContain(ally);
    expect(wrapper.find(`[data-test=player-${ally}]`).text()).toContain("人狼");
    expect(wrapper.find(`[data-test=player-${ally}]`).attributes("disabled")).toBeDefined();
    // 選ぶまで確定できない
    expect(wrapper.find("[data-test=confirm]").attributes("disabled")).toBeDefined();
    await wrapper.find(`[data-test=player-${target}]`).trigger("click");
    expect(wrapper.find("[data-test=confirm]").text()).toContain(`${target} を襲撃する`);
    await wrapper.find("[data-test=confirm]").trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "NIGHT_ACTION", target, playerId: wolf }]]);
  });

  it("仲間の人狼が選んだ襲撃先が人狼にだけ見える", () => {
    const engine = startedEngine();
    const [wolf, ally] = playerWith(engine, "werewolf");
    const [target] = playerWith(engine, "villager");
    engine.dispatch({ type: "NIGHT_ACTION", playerId: ally!, target: target! });

    expect(mountAs(engine.getMaskedState(wolf!), wolf).text()).toContain(`${target} を襲う`);
    const [villager] = playerWith(engine, "villager");
    expect(mountAs(engine.getMaskedState(villager!), villager).text()).not.toContain("を襲う");
  });

  it("占い師: 朝に結果が手元に出て、一覧に白黒の印が付く", () => {
    const engine = startedEngine();
    const [seer] = playerWith(engine, "seer");
    const [wolf] = playerWith(engine, "werewolf");
    engine.dispatch({ type: "NIGHT_ACTION", playerId: seer!, target: wolf! });
    finishNight(engine);

    const wrapper = mountAs(engine.getMaskedState(seer!), seer);
    expect(wrapper.find("[data-test=phase]").text()).toBe("昼の話し合い");
    expect(wrapper.find("[data-test=notes]").text()).toContain(`${wolf} は 人狼陣営`);
    expect(wrapper.find(`[data-test=player-${wolf}] .chip.divined`).text()).toContain("人狼");
    expect(wrapper.find("[data-test=announcement]").text()).toContain("朝になりました");
  });

  it("話し合いを終えるボタンで SKIP_DISCUSSION、投票では確定と棄権を送る", async () => {
    const engine = startedEngine();
    finishNight(engine);
    const me = engine.getState().alivePlayers[0]!;
    const day = mountAs(engine.getMaskedState(me), me);
    await day.find("[data-test=skip]").trigger("click");
    expect(day.emitted("action")).toEqual([[{ type: "SKIP_DISCUSSION", playerId: me }]]);

    for (const p of [...engine.getState().activePlayers!]) {
      engine.dispatch({ type: "SKIP_DISCUSSION", playerId: p });
    }
    const target = engine.getState().alivePlayers[1]!;
    const vote = mountAs(engine.getMaskedState(me), me);
    expect(vote.find("[data-test=phase]").text()).toBe("投票");
    await vote.find(`[data-test=player-${target}]`).trigger("click");
    await vote.find("[data-test=confirm]").trigger("click");
    await vote.find("[data-test=pass]").trigger("click");
    expect(vote.emitted("action")).toEqual([
      [{ type: "VOTE", target, playerId: me }],
      [{ type: "PASS", playerId: me }],
    ]);
  });

  it("死者には操作が出ず、死者の役職は伏せたまま", () => {
    const engine = startedEngine();
    finishNight(engine);
    const dead = engine.getState().deadPlayers[0]!.playerId;
    const alive = engine
      .getState()
      .alivePlayers.find((p) => engine.getState().roles[p]!.value !== "werewolf")!;

    const asDead = mountAs(engine.getMaskedState(dead), dead);
    expect(asDead.find("[data-test=skip]").exists()).toBe(false);
    expect(asDead.text()).toContain("死者は話せません");

    const card = mountAs(engine.getMaskedState(alive), alive).find(`[data-test=player-${dead}]`);
    expect(card.text()).toContain("1 日目の夜に襲撃");
    expect(card.find(".chip.role").exists()).toBe(false);
  });

  it("おすすめの手（hint）の相手のカードを光らせる", () => {
    const engine = startedEngine();
    const [seer] = playerWith(engine, "seer");
    const [wolf] = playerWith(engine, "werewolf");
    const wrapper = mount(Werewolf, {
      props: {
        state: engine.getMaskedState(seer!),
        myPlayerId: seer,
        hint: { type: "NIGHT_ACTION", target: wolf, playerId: seer },
      },
      global: {
        plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
      },
    });
    expect(wrapper.findAll(".player-card.hinted").map((c) => c.attributes("data-test"))).toEqual([
      `player-${wolf}`,
    ]);
  });

  it("観戦者には役職が出ず、操作も出ない", () => {
    const engine = startedEngine();
    const wrapper = mountAs(engine.getMaskedState("SPECTATOR"), "SPECTATOR");
    expect(wrapper.find("[data-test=my-role]").exists()).toBe(false);
    expect(wrapper.text()).toContain("観戦中");
    expect(wrapper.findAll(".player-card .chip.role")).toHaveLength(0);
  });

  it("終局で勝った陣営と全員の役職を出す", () => {
    const engine = startedEngine();
    // 人狼を全員抜けさせて村人陣営の勝ちにする
    for (const wolf of playerWith(engine, "werewolf")) {
      engine.dispatch({ type: "LEAVE", playerId: wolf, timestamp: 2 });
    }
    expect(engine.getState().status).toBe("FINISHED");
    const [villager] = playerWith(engine, "villager");
    const wrapper = mountAs(engine.getMaskedState(villager!), villager);
    expect(wrapper.find("[data-test=results]").text()).toContain("村人陣営の勝利");
    expect(wrapper.findAll(".player-card .chip.role")).toHaveLength(PLAYERS.length);
  });
});
