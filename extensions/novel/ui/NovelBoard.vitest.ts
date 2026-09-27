import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { messagesFor } from "@/i18n";
import { NovelRuleset } from "@engine/ext-novel/rules/NovelRuleset";
import type { NovelState } from "@engine/ext-novel/rules/types";
import NovelBoard from "@engine/ext-novel/ui/NovelBoard.vue";

// jsdom 用の簡易 Canvas 2D コンテキストモック
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = (() => ({
    fillRect: () => {},
    stroke: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    setLineDash: () => {},
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
}

const me = "reina";

const mountAs = (state: NovelState) =>
  mount(NovelBoard, {
    props: { state, myPlayerId: me },
    global: {
      plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
    },
  });

describe("NovelBoard.vue", () => {
  it("初期レンダリング: HUD、章タイトル、理性ゲージ、話者が表示される", () => {
    const state = NovelRuleset.getInitialState({ players: { "1": me } });
    const wrapper = mountAs(state);

    expect(wrapper.find(".hud-header").exists()).toBe(true);
    expect(wrapper.find(".chapter-badge").text()).toContain("Chapter 1");
    expect(wrapper.find(".sanity-fill").exists()).toBe(true);
    expect(wrapper.find(".speaker-name").text()).toBe("神代 玲奈");
  });

  it("ダイアログボックスクリックで NEXT アクションが emit される", async () => {
    const state = NovelRuleset.getInitialState({ players: { "1": me } });
    const wrapper = mountAs(state);

    // タイピング完了状態にするためクリック
    await wrapper.find(".dialogue-box").trigger("click");
    // もう一度クリックして次へ
    await wrapper.find(".dialogue-box").trigger("click");

    expect(wrapper.emitted("action")).toBeDefined();
    const actions = wrapper.emitted("action");
    expect(actions?.some((a) => (a[0] as { type: string }).type === "NEXT")).toBe(true);
  });

  it("選択肢ノードで選択肢が表示され、クリックで SELECT アクションが emit される", async () => {
    const state = NovelRuleset.getInitialState({
      startNodeId: "c1_choice_1",
      players: { "1": me },
    });
    const wrapper = mountAs(state);

    const choices = wrapper.findAll(".choice-btn");
    expect(choices.length).toBeGreaterThan(0);

    await choices[0].trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "SELECT", choiceIndex: 0, playerId: me }]]);
  });

  it("波形同期ミニゲーム画面が表示され、チューニング操作と提出ができる", async () => {
    const state = NovelRuleset.getInitialState({
      startNodeId: "c2_waveform_game",
      players: { "1": me },
    });
    const wrapper = mountAs(state);

    expect(wrapper.find(".oscillator-screen").exists()).toBe(true);
    expect(wrapper.find(".submit-action-btn").exists()).toBe(true);

    await wrapper.find(".submit-action-btn").trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "WAVEFORM_SUBMIT", playerId: me }]]);
  });

  it("サーキットミニゲーム画面が表示され、回転と提出ができる", async () => {
    const state = NovelRuleset.getInitialState({
      startNodeId: "c3_circuit_game",
      players: { "1": me },
    });
    const wrapper = mountAs(state);

    expect(wrapper.find(".circuit-grid").exists()).toBe(true);
    const cells = wrapper.findAll(".circuit-cell");
    expect(cells.length).toBe(16);

    await cells[0].trigger("click");
    expect(wrapper.emitted("action")?.[0]).toEqual([
      { type: "CIRCUIT_ROTATE", index: 0, playerId: me },
    ]);

    await wrapper.find(".submit-action-btn").trigger("click");
    expect(wrapper.emitted("action")?.[1]).toEqual([{ type: "CIRCUIT_SUBMIT", playerId: me }]);
  });

  it("終局時にエンディングカードが表示され、RESTART ボタンが動作する", async () => {
    let state = NovelRuleset.getInitialState({
      startNodeId: "ending_true_03",
      players: { "1": me },
    });
    state = NovelRuleset.reduce(state, { type: "NEXT", playerId: me });

    expect(state.status).toBe("FINISHED");
    const wrapper = mountAs(state);

    expect(wrapper.find(".ending-overlay").exists()).toBe(true);
    expect(wrapper.find(".restart-btn").exists()).toBe(true);

    await wrapper.find(".restart-btn").trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "RESTART", playerId: me }]]);
  });

  it("言語トグルボタンをクリックすると SET_LOCALE アクションが emit される", async () => {
    const state = NovelRuleset.getInitialState({ players: { "1": me } });
    const wrapper = mountAs(state);

    const langBtn = wrapper.find(".lang-btn");
    expect(langBtn.exists()).toBe(true);
    expect(langBtn.text()).toContain("EN");

    await langBtn.trigger("click");
    expect(wrapper.emitted("action")).toEqual([
      [{ type: "SET_LOCALE", locale: "en", playerId: me }],
    ]);
  });

  it("locale が en の場合、話者や章名が英語で描画される", () => {
    const state = NovelRuleset.getInitialState({ players: { "1": me }, initialLocale: "en" });
    const wrapper = mountAs(state);

    expect(wrapper.find(".speaker-name").text()).toBe("Reina Kamishiro");
    expect(wrapper.find(".chapter-badge").text()).toContain("Chapter 1");
    expect(wrapper.find(".lang-btn").text()).toContain("JA");
  });
});
