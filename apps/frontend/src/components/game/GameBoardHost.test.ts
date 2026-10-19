// GameBoardHost: 拡張機能の盤面を mount(el, ctx) で載せ、props の変化を update で、外すときを unmount で伝える。
// Vue の盤面（defineVueBoard）はホストの appContext の下に載るので、ホストの i18n がそのまま使える。
import { describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { createI18n, useI18n } from "vue-i18n";
import type { BaseGameState } from "@engine/sdk/GameRules";
import { defineGameBoard, type GameBoardProps } from "@engine/sdk/ui";
import { defineVueBoard, useGameHost } from "@engine/sdk/vue";

const loadGameBoard = vi.fn();
vi.mock("@/games/registry", () => ({ loadGameBoard: (type: string) => loadGameBoard(type) }));

const { default: GameBoardHost } = await import("@/components/game/GameBoardHost.vue");

/** ホストのアプリと同じく i18n を入れる（GameBoardHost は盤面に渡す文言 ctx.i18n を作るのに使う） */
const makeI18n = () =>
  createI18n({
    legacy: false,
    locale: "ja",
    messages: {
      ja: { hello: "こんにちは", greet: "{name} さん" },
      en: { hello: "Hello", greet: "Hi {name}" },
    },
  });
const withI18n = () => ({ global: { plugins: [makeI18n()] } });

const state = (version: number): BaseGameState => ({
  status: "PLAYING",
  players: { "1": "alice" },
  activePlayers: ["alice"],
  version,
  hash: "",
});

describe("GameBoardHost", () => {
  it("フレームワークを使わない盤面を mount / update / unmount する", async () => {
    const calls: string[] = [];
    let lastProps: GameBoardProps<BaseGameState> | null = null;
    const board = defineGameBoard({
      mount(el, ctx) {
        calls.push("mount");
        lastProps = ctx.props;
        const button = document.createElement("button");
        button.textContent = `v${ctx.props.state.version}`;
        button.onclick = () => ctx.send({ type: "PING", playerId: "alice" });
        el.appendChild(button);
        return {
          update(props) {
            calls.push("update");
            lastProps = props;
            button.textContent = `v${props.state.version}`;
          },
          unmount() {
            calls.push("unmount");
            button.remove();
          },
        };
      },
    });
    loadGameBoard.mockReturnValue(Promise.resolve(board));

    const wrapper = mount(GameBoardHost, {
      props: { gameType: "plain", state: state(1), myPlayerId: "alice", gameId: "g1" },
      ...withI18n(),
    });
    await flushPromises();
    expect(calls).toEqual(["mount"]);
    expect(lastProps).toMatchObject({ myPlayerId: "alice", gameId: "g1" });
    expect(wrapper.find("button").text()).toBe("v1");

    await wrapper.find("button").trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "PING", playerId: "alice" }]]);

    await wrapper.setProps({ state: state(2) });
    expect(calls).toEqual(["mount", "update"]);
    expect(wrapper.find("button").text()).toBe("v2");

    wrapper.unmount();
    expect(calls).toEqual(["mount", "update", "unmount"]);
  });

  it("読み込み中に外されたら盤面を載せない", async () => {
    const mountSpy = vi.fn();
    let resolve!: (b: unknown) => void;
    loadGameBoard.mockReturnValue(new Promise((r) => (resolve = r)));
    const wrapper = mount(GameBoardHost, {
      props: { gameType: "slow", state: state(1) },
      ...withI18n(),
    });
    wrapper.unmount();
    resolve(defineGameBoard({ mount: mountSpy }));
    await flushPromises();
    expect(mountSpy).not.toHaveBeenCalled();
  });

  it("読み込みに失敗したらエラーを出す", async () => {
    loadGameBoard.mockReturnValue(Promise.reject(new Error("boom")));
    const wrapper = mount(GameBoardHost, {
      props: { gameType: "broken", state: state(1) },
      ...withI18n(),
    });
    await flushPromises();
    expect(wrapper.text()).toContain("boom");
  });

  it("フレームワークを使わない盤面には ctx.i18n でホストの文言を渡し、言語の切り替えを知らせる", async () => {
    const i18n = makeI18n();
    const seen: string[] = [];
    let offCalled = false;
    const board = defineGameBoard({
      mount(el, ctx) {
        const p = document.createElement("p");
        const render = () => {
          p.textContent = `${ctx.i18n!.locale}: ${ctx.i18n!.t("greet", { name: "alice" })}`;
          seen.push(p.textContent);
        };
        const off = ctx.i18n!.onChange(render);
        render();
        el.appendChild(p);
        return {
          update() {},
          unmount() {
            off();
            offCalled = true;
            p.remove();
          },
        };
      },
    });
    loadGameBoard.mockReturnValue(Promise.resolve(board));

    const wrapper = mount(GameBoardHost, {
      props: { gameType: "canvas", state: state(1) },
      global: { plugins: [i18n] },
    });
    await flushPromises();
    expect(wrapper.text()).toBe("ja: alice さん");

    i18n.global.locale.value = "en";
    await flushPromises();
    expect(wrapper.text()).toBe("en: Hi alice");

    // 外した後は知らせない
    wrapper.unmount();
    expect(offCalled).toBe(true);
    i18n.global.locale.value = "ja";
    await flushPromises();
    expect(seen).toEqual(["ja: alice さん", "en: Hi alice"]);
  });

  it("Vue の盤面はホストの i18n と GameHost をそのまま使える", async () => {
    const i18n = makeI18n();
    const VueBoard = defineComponent({
      props: { state: { type: Object, required: true } },
      setup() {
        const { t } = useI18n();
        const host = useGameHost();
        return () => h("p", `${t("hello")} ${typeof host.createLocalEngine}`);
      },
    });
    loadGameBoard.mockReturnValue(Promise.resolve(defineVueBoard(VueBoard)));

    const wrapper = mount(GameBoardHost, {
      props: { gameType: "vue", state: state(1) },
      global: { plugins: [i18n] },
    });
    await flushPromises();
    expect(wrapper.text()).toContain("こんにちは function");

    // ホストの言語切り替えに追従する（同じ i18n のインスタンス）
    i18n.global.locale.value = "en";
    await flushPromises();
    expect(wrapper.text()).toContain("Hello function");

    // 盤面を外してもホストの i18n は壊れない
    wrapper.unmount();
    expect(i18n.global.t("hello")).toBe("Hello");
  });
});
