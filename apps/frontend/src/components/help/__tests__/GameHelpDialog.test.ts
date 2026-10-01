// ヘルプ: 章（Markdown）・この部屋のルール・用語集・チュートリアル。
// 盤面（GameBoardHost）は差し替え、渡した props と盤面から届く手だけを見る
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, type PropType } from "vue";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import i18n from "@/i18n";
import GameHelpDialog from "@/components/help/GameHelpDialog.vue";
import HelpMarkdown from "@/components/help/HelpMarkdown";
import HelpTutorial from "@/components/help/HelpTutorial.vue";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
// jsdom は scrollIntoView を持たない（用語集で用語までスクロールする）
Element.prototype.scrollIntoView = vi.fn();

/** 盤面の代わり: 受け取った props を data 属性に出す */
const BoardStub = defineComponent({
  name: "GameBoardHost",
  props: {
    gameType: { type: String, default: "" },
    state: { type: Object as PropType<BaseGameState>, required: true },
    myPlayerId: { type: String, default: undefined },
    hint: { type: Object as PropType<BaseGameAction>, default: undefined },
  },
  emits: ["action"],
  setup(props) {
    return () =>
      h("div", {
        class: "board-stub",
        "data-board": JSON.stringify((props.state as { board?: unknown }).board ?? null),
        "data-viewer": props.myPlayerId,
        "data-hint": JSON.stringify(props.hint ?? null),
      });
  },
});

const vuetify = createVuetify({ components, directives });
const global = {
  plugins: [vuetify, i18n],
  stubs: { GameBoardHost: BoardStub, VDialog: { template: "<div><slot /></div>" } },
};

const setLocale = (l: "ja" | "en") =>
  ((i18n.global.locale as unknown as { value: string }).value = l);

describe("GameHelpDialog", () => {
  beforeEach(() => setLocale("en"));

  it("章・チュートリアル・用語集のタブを出し、章の本文を Markdown で描く", async () => {
    const wrapper = mount(GameHelpDialog, {
      props: { modelValue: true, gameType: "tictactoe" },
      global,
    });
    await flushPromises();
    const tabs = wrapper.findAll(".v-tab").map((t) => t.text());
    expect(tabs).toEqual(["How to Play", "Rules", "Winning", "Tips", "Try it", "Glossary"]);

    await wrapper.find("[data-test=help-tab-rules]").trigger("click");
    const list = wrapper.find(".help-markdown ol");
    expect(list.findAll("li")).toHaveLength(3);
    expect(list.find(".help-term").text()).toBe("Draw");
  });

  it("本文の ::board は図解の局面とおすすめの手を盤面に渡す（操作はできない）", async () => {
    const wrapper = mount(GameHelpDialog, {
      props: { modelValue: true, gameType: "tictactoe" },
      global,
    });
    await wrapper.find("[data-test=help-tab-win]").trigger("click");
    const board = wrapper.find(".board-stub");
    expect(JSON.parse(board.attributes("data-board")!)).toEqual([1, -1, 0, -1, 1, 0, 0, 0, 0]);
    expect(board.attributes("data-viewer")).toBe("you");
    expect(JSON.parse(board.attributes("data-hint")!)).toMatchObject({ type: "PLACE", index: 8 });
    expect(wrapper.find(".help-board.read-only").exists()).toBe(true);
  });

  it("用語のリンクを押すと用語集を開き、その用語を目立たせる", async () => {
    const wrapper = mount(GameHelpDialog, {
      props: { modelValue: true, gameType: "tictactoe" },
      global,
      attachTo: document.body,
    });
    await wrapper.find("[data-test=help-tab-tips]").trigger("click");
    await wrapper.find(".help-term").trigger("click");
    await flushPromises();
    await new Promise((r) => setTimeout(r, 0));
    await flushPromises();
    expect(wrapper.find(".glossary-panel").exists()).toBe(true);
    expect(wrapper.find(".glossary-entry.focused .glossary-term").text()).toBe("Threat");
    wrapper.unmount();
  });

  it("対局の状態を渡すと「この部屋のルール」を最初に出す", async () => {
    const state = { status: "PLAYING", size: 6, board: [] } as unknown as BaseGameState;
    const wrapper = mount(GameHelpDialog, {
      props: { modelValue: true, gameType: "reversi", state },
      global,
    });
    await flushPromises();
    expect(wrapper.findAll(".v-tab")[0]!.text()).toBe("This room");
    expect(wrapper.find(".help-section").text()).toContain("The board is 6×6.");
  });

  it("章を持たない（文言の無い）ゲームは「遊び方」だけを出す", async () => {
    const wrapper = mount(GameHelpDialog, {
      props: { modelValue: true, gameType: "no_such_game" },
      global,
    });
    await flushPromises();
    expect(wrapper.findAll(".v-tab").map((t) => t.text())).toEqual(["How to Play"]);
    expect(wrapper.find(".help-section").text()).toContain(
      "Game details are currently unavailable.",
    );
  });
});

describe("HelpMarkdown", () => {
  it("HTML は解釈せず文字として出し、表・補足を描く", () => {
    const wrapper = mount(HelpMarkdown, {
      props: {
        gameType: "tictactoe",
        source: "<img src=x onerror=alert(1)>\n\n| a | b |\n|---|---|\n| **1** | 2 |\n\n> tip",
      },
      global,
    });
    expect(wrapper.find("img").exists()).toBe(false);
    expect(wrapper.text()).toContain("<img src=x onerror=alert(1)>");
    expect(wrapper.findAll("td strong").map((s) => s.text())).toEqual(["1"]);
    expect(wrapper.find(".help-tip").text()).toBe("tip");
  });
});

describe("HelpTutorial", () => {
  beforeEach(() => setLocale("en"));

  const mountTutorial = () =>
    mount(HelpTutorial, {
      props: { gameType: "tictactoe", tutorialId: "basics" },
      global,
    });
  const board = (w: ReturnType<typeof mountTutorial>) => w.findComponent(BoardStub);

  it("説明 → 指定の手 → 相手の応手、と進み、違う手は理由つきで断る", async () => {
    const wrapper = mountTutorial();
    expect(wrapper.text()).toContain("1 / 5");
    await wrapper.find("[data-test=tutorial-next]").trigger("click");
    expect(wrapper.text()).toContain("Start in the center");
    expect(JSON.parse(board(wrapper).attributes("data-hint")!)).toMatchObject({ index: 4 });

    // 求めていない手
    board(wrapper).vm.$emit("action", { type: "PLACE", index: 0, playerId: "you" });
    await flushPromises();
    expect(wrapper.find("[data-test=tutorial-feedback]").text()).toContain("try the one");

    // 正しい手 → 相手（cpu1）が 1 に置く
    board(wrapper).vm.$emit("action", { type: "PLACE", index: 4, playerId: "you" });
    await flushPromises();
    expect(JSON.parse(board(wrapper).attributes("data-board")!)).toEqual([
      0, -1, 0, 0, 1, 0, 0, 0, 0,
    ]);
    expect(wrapper.text()).toContain("3 / 5");

    // 埋まったマスはルールセットの理由（rejections.OCCUPIED）
    board(wrapper).vm.$emit("action", { type: "PLACE", index: 1, playerId: "you" });
    await flushPromises();
    expect(wrapper.find("[data-test=tutorial-feedback]").text()).toBe(
      "That square is already taken. Pick an empty one.",
    );
  });

  it("最後まで進むと完了の文言を出す", async () => {
    const wrapper = mountTutorial();
    await wrapper.find("[data-test=tutorial-next]").trigger("click");
    for (const index of [4, 0, 6, 3]) {
      board(wrapper).vm.$emit("action", { type: "PLACE", index, playerId: "you" });
      await flushPromises();
    }
    expect(wrapper.text()).toContain("You won!");
  });
});
