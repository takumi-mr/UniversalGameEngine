// extensions/equilibrium/ui/Equilibrium.vitest.ts
// 画面の配線を検証する: マスク済み状態の表示（相手の手札・入札額は伏せる）と、
// 入札 / パス / カード使用（対象選択）/ 目標変更 / ブラフ / 生贄 / ターン終了の送信、観戦・終局の表示。
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import {
  EquilibriumRuleset,
  type Card,
  type EquilibriumAction,
  type EquilibriumState,
} from "@engine/ext-equilibrium/rules/EquilibriumRuleset";
import { messagesFor } from "@/i18n";
import Equilibrium from "@engine/ext-equilibrium/ui/Equilibrium.vue";

const P = ["alice", "bob", "carol"];
type Engine = UniversalEngine<EquilibriumState, EquilibriumAction>;

function startedEngine(): Engine {
  const engine = new UniversalEngine<EquilibriumState, EquilibriumAction>(EquilibriumRuleset, {
    clientSeed: "c",
    serverSeed: "s",
  });
  for (const id of P) engine.dispatch({ type: "JOIN", playerId: id });
  engine.dispatch({ type: "START", playerId: P[0] });
  return engine;
}

/** alice だけが入札して落札し、メインフェーズで alice の手番にする */
function mainPhaseEngine(): Engine {
  const engine = startedEngine();
  engine.dispatch({ type: "BID", playerId: "alice", amount: 1 });
  engine.dispatch({ type: "PASS_AUCTION", playerId: "bob" });
  engine.dispatch({ type: "PASS_AUCTION", playerId: "carol" });
  return engine;
}

function giveCards(engine: Engine, id: string, cards: Card[]) {
  const s = structuredClone(engine.getState());
  const p = s.playerData[id];
  p.hand = { ...p.hand, value: cards, maskedValue: cards.map(() => p.hand.maskedValue) };
  engine.loadState(s, engine.getReplayData());
}

const mountAs = (engine: Engine, me?: string) =>
  mount(Equilibrium, {
    props: { state: engine.getMaskedState(me ?? "SPECTATOR"), myPlayerId: me },
    global: {
      plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
    },
  });

describe("Equilibrium.vue", () => {
  it("オークション: プール・相手 2 人・入札パネルが出て、入札 / パスを送る", async () => {
    const engine = startedEngine();
    const wrapper = mountAs(engine, "alice");

    expect(wrapper.findAll("[data-test=opponent]")).toHaveLength(2);
    expect(wrapper.text()).toContain("魂のオークション");
    expect(wrapper.findAll(".pool .card-face").length).toBe(engine.getState().auctionPool.length);

    await wrapper.find("[data-test=bid]").trigger("click");
    await wrapper.find("[data-test=pass]").trigger("click");
    expect(wrapper.emitted("action")).toEqual([
      [{ type: "BID", amount: 1, playerId: "alice" }],
      [{ type: "PASS_AUCTION", playerId: "alice" }],
    ]);
  });

  it("入札後は自分の額だけが見え、相手には「入札済み」とだけ出る", () => {
    const engine = startedEngine();
    engine.dispatch({ type: "BID", playerId: "alice", amount: 4 });

    const mine = mountAs(engine, "alice");
    expect(mine.find("[data-test=bid-panel]").exists()).toBe(false);
    expect(mine.text()).toContain("入札しました: 👻 4");

    const theirs = mountAs(engine, "bob");
    expect(theirs.text()).toContain("入札済み");
    expect(theirs.text()).not.toContain("入札しました");
  });

  it("メインフェーズ: 対象を取るカードは相手を選んでから PLAY_CARD を送る", async () => {
    const engine = mainPhaseEngine();
    const strike: Card = { id: "s", type: "ATTACK", name: "Strike", value: 2, cost: 1 };
    const guard: Card = { id: "g", type: "DEFENSE", name: "Guard", value: 2, cost: 1 };
    giveCards(engine, "alice", [strike, guard]);
    const wrapper = mountAs(engine, "alice");

    const [strikeCard, guardCard] = wrapper.findAll("[data-test=hand-card]");
    await guardCard.find("[data-test=play]").trigger("click");
    await strikeCard.find("[data-test=play]").trigger("click");
    // 対象選択中: 生きている相手 2 人が選べる
    expect(wrapper.findAll("[data-test=target]")).toHaveLength(2);
    await wrapper.findAll("[data-test=target]")[1].trigger("click");

    expect(wrapper.emitted("action")).toEqual([
      [{ type: "PLAY_CARD", cardId: "g", playerId: "alice" }],
      [{ type: "PLAY_CARD", cardId: "s", targetId: "carol", playerId: "alice" }],
    ]);
    expect(wrapper.findAll("[data-test=target]")).toHaveLength(0);
  });

  it("目標カード・生贄・ブラフ・ターン終了を送る", async () => {
    const engine = mainPhaseEngine();
    const goal: Card = { id: "goal", type: "GOAL", name: "Collector", value: 8, cost: 0 };
    giveCards(engine, "alice", [goal]);
    const wrapper = mountAs(engine, "alice");

    await wrapper.find("[data-test=set-goal]").trigger("click");
    await wrapper.find("[data-test=sacrifice]").trigger("click");
    await wrapper.find("[data-test=bluff]").trigger("click");
    await wrapper.find(".bluff-option").trigger("click");
    await wrapper.find("[data-test=end-turn]").trigger("click");

    const sent = (wrapper.emitted("action") ?? []).map(([a]) => (a as EquilibriumAction).type);
    expect(sent).toEqual(["ALTER_GOAL", "SACRIFICE", "BLUFF_REVEAL", "END_TURN"]);
  });

  it("手番でない人・観戦者には操作ボタンを出さない", () => {
    const engine = mainPhaseEngine();
    const bob = mountAs(engine, "bob");
    expect(bob.find(".action-bar").exists()).toBe(false);
    expect(bob.text()).toContain("alice の手番です");

    const spectator = mountAs(engine);
    expect(spectator.findAll("[data-test=opponent]")).toHaveLength(3);
    expect(spectator.find(".hand-section").exists()).toBe(false);
    expect(spectator.text()).toContain("観戦中");
  });

  it("相手の手札は枚数だけ、ログは公開情報として表示される", () => {
    const engine = mainPhaseEngine();
    const wrapper = mountAs(engine, "bob");
    const handSize = engine.getState().playerData.alice.hand.value.length;
    expect(wrapper.text()).toContain(`手札 ${handSize}`);
    expect(wrapper.find(".log").text()).toContain("alice が 👻 1 で");
  });

  it("終局すると勝者を表示する", () => {
    const engine = mainPhaseEngine();
    const s = structuredClone(engine.getState());
    s.playerData.bob.hp = 0;
    s.playerData.carol.hp = 0;
    engine.loadState(s, engine.getReplayData());
    engine.dispatch({ type: "END_TURN", playerId: "alice" });
    expect(engine.getState().status).toBe("FINISHED");

    const wrapper = mountAs(engine, "alice");
    expect(wrapper.find("[data-test=result]").text()).toContain("alice");
    expect(wrapper.find(".action-bar").exists()).toBe(false);
  });
});
