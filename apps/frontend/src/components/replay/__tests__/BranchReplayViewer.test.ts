import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import { h } from "vue";
import type { BaseGameAction, BaseGameState, GameRecord, GameRuleset } from "@engine/sdk";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import BranchReplayViewer from "@/components/replay/BranchReplayViewer.vue";
import en from "@/i18n/locales/en.json";

function record() {
  const e = new UniversalEngine(TicTacToeRuleset, { clientSeed: "c", serverSeed: "s" });
  e.dispatch({ type: "JOIN", playerId: "p1" });
  e.dispatch({ type: "JOIN", playerId: "p2" });
  e.dispatch({ type: "START" });
  for (const [playerId, index] of [
    ["p1", 0],
    ["p2", 3],
    ["p1", 1],
    ["p2", 4],
    ["p1", 2],
  ] as const) {
    e.dispatch({ type: "PLACE", index, playerId });
  }
  return e.getGameRecord("g") as unknown as GameRecord<BaseGameState, BaseGameAction>;
}

// jsdom には matchMedia が無い（VSwitch が読む）
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent: () => false,
  onchange: null,
})) as typeof window.matchMedia;

const place = (index: number, playerId: string) =>
  ({ type: "PLACE", index, playerId }) as BaseGameAction;

function mountViewer() {
  let captured: { state: BaseGameState; onAction: (a: BaseGameAction) => void } | null = null;
  const wrapper = mount(BranchReplayViewer, {
    props: {
      record: record(),
      ruleset: TicTacToeRuleset as unknown as GameRuleset<BaseGameState, BaseGameAction>,
      gameType: "tictactoe",
    },
    slots: {
      default: (p: { state: BaseGameState; onAction: (a: BaseGameAction) => void }) => {
        captured = p;
        return h("div", { class: "board" });
      },
    },
    global: {
      plugins: [
        createVuetify({ components, directives }),
        createI18n({ legacy: false, locale: "en", messages: { en } }),
      ],
    },
  });
  return { wrapper, board: () => captured! };
}

describe("BranchReplayViewer", () => {
  it("本線をたどり、探索中に盤面から指した手が分岐になる", async () => {
    const { wrapper, board } = mountViewer();
    const nodes = () => wrapper.findAll(".tree .node");
    expect(nodes().length).toBe(9); // 開始 + JOIN,JOIN,START + 5 手 = 0..8

    await nodes()[5].trigger("click");
    expect(board().state.status).toBe("PLAYING");

    // 探索中でなければ盤面の操作は無視される
    board().onAction(place(5, "p1"));
    await wrapper.vm.$nextTick();
    expect(wrapper.findAll(".lane").length).toBe(1);

    await wrapper.find(".branch-row input[type=checkbox]").setValue(true);
    board().onAction(place(5, "p1"));
    await wrapper.vm.$nextTick();
    expect(wrapper.findAll(".lane").length).toBe(2);
    expect(wrapper.find(".node.current").classes()).toContain("branch");
    expect((board().state as unknown as { board: number[] }).board[5]).toBe(1);

    // 不正な手は分岐を増やさず通知する
    board().onAction(place(5, "p2"));
    await wrapper.vm.$nextTick();
    expect(wrapper.findAll(".lane").length).toBe(2);
    expect(wrapper.find(".notice").exists()).toBe(true);
  });
});
