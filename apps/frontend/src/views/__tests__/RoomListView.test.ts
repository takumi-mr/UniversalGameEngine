// 部屋作成のダイアログ: 乱数を使うゲームはクイック作成でも seed を聞き、ルールの設定があるゲームは設定を選んでから作る。
// どちらも無いゲーム（チェス等）は聞かずにすぐ作る
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import i18n from "@/i18n";
import RoomListView from "@/views/RoomListView.vue";
import { useRoomStore } from "@/store/room";
import { useBotStore } from "@/store/bots";

const route = { params: { gameType: "equilibrium" as string } };
const push = vi.fn();
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ push }) }));

const createGame = vi.fn(async (_req: Record<string, unknown>) => Promise.resolve("room-1"));
vi.mock("../../../network/SocketIoClient", () => ({
  SocketIoClient: class {
    createGame = createGame;
    disconnect() {}
  },
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
// v-switch（プライベートの部屋）が prefers-reduced-motion を見るが jsdom には matchMedia がない
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
}));

function mountView(gameType: string) {
  route.params.gameType = gameType;
  (i18n.global.locale as unknown as { value: string }).value = "ja";
  const pinia = createPinia();
  setActivePinia(pinia);
  vi.spyOn(useRoomStore(), "fetchRooms").mockResolvedValue(undefined as never);
  vi.spyOn(useBotStore(), "fetchAvailable").mockResolvedValue(undefined as never);
  const vuetify = createVuetify({ components, directives });
  return mount(RoomListView, {
    global: { plugins: [vuetify, i18n, pinia] },
    attachTo: document.body,
  });
}

/** 作成メニューを開いて項目を押す（メニューとダイアログは body 直下に描画される） */
async function clickCreateItem(wrapper: ReturnType<typeof mountView>, testId: string) {
  const openBtn = wrapper.findAll("button").find((b) => b.text().includes("新しいルームを作成"));
  await openBtn!.trigger("click");
  await flushPromises();
  (document.querySelector(`[data-testid=${testId}]`) as HTMLElement).click();
  await flushPromises();
}

describe("RoomListView の部屋作成", () => {
  beforeEach(() => {
    createGame.mockClear();
    push.mockClear();
    document.body.innerHTML = "";
  });

  it("乱数を使うゲームは seed 入力のダイアログを挟み、入力した seed を着席時に提出する", async () => {
    const wrapper = mountView("equilibrium");
    await clickCreateItem(wrapper, "create-human");

    expect(createGame).not.toHaveBeenCalled();
    const input = document.querySelector(
      "[data-testid=create-seed-input] input",
    ) as HTMLInputElement;
    expect(input).not.toBeNull();
    input.value = "my-seed";
    input.dispatchEvent(new Event("input"));
    await flushPromises();
    (document.querySelector("[data-testid=create-confirm]") as HTMLElement).click();
    await flushPromises();

    // seed は作成直後の着席（createGame の自動 join）で提出する（参加者と同じく提出 seed として記録される）
    expect(createGame).toHaveBeenCalledWith({
      type: "EQUILIBRIUM",
      gameOptions: {},
      joinClientSeed: "my-seed",
    });
    expect(push).toHaveBeenCalledWith("/game/equilibrium/room-1");
    wrapper.unmount();
  });

  it("Quick AI Match も seed を聞き、空なら seed を提出しない", async () => {
    const wrapper = mountView("texas_holdem");
    await clickCreateItem(wrapper, "create-ai");
    (document.querySelector("[data-testid=create-confirm]") as HTMLElement).click();
    await flushPromises();

    expect(createGame).toHaveBeenCalledWith({
      type: "TEXAS_HOLDEM",
      gameOptions: { addAi: "random" },
    });
    expect(push).toHaveBeenCalledWith("/game/texas_holdem/room-1");
    wrapper.unmount();
  });

  it("ルールの設定も乱数も無いゲームはダイアログを出さずにすぐ作る", async () => {
    const wrapper = mountView("chess");
    await clickCreateItem(wrapper, "create-human");

    expect(document.querySelector("[data-testid=create-seed-input]")).toBeNull();
    expect(createGame).toHaveBeenCalledWith({ type: "CHESS", gameOptions: {} });
    wrapper.unmount();
  });

  it("ルールの設定があるゲームは既定値を入れたダイアログを出し、選んだ値で作る（乱数を使わなければ seed は聞かない）", async () => {
    const wrapper = mountView("reversi");
    await clickCreateItem(wrapper, "create-human");

    expect(createGame).not.toHaveBeenCalled();
    expect(document.querySelector("[data-testid=create-options]")).not.toBeNull();
    expect(document.querySelector("[data-testid=create-seed-input]")).toBeNull();
    // 盤のサイズの選択肢（偶数だけ）から 10 を選ぶ
    const select = wrapper.findComponent({ name: "VSelect" });
    expect(select.props("modelValue")).toBe(8);
    expect((select.props("items") as { value: number }[]).map((i) => i.value)).toEqual([
      4, 6, 8, 10, 12, 14, 16,
    ]);
    select.vm.$emit("update:modelValue", 10);
    await flushPromises();
    (document.querySelector("[data-testid=create-confirm]") as HTMLElement).click();
    await flushPromises();

    expect(createGame).toHaveBeenCalledWith({ type: "REVERSI", gameOptions: { size: 10 } });
    wrapper.unmount();
  });

  it("サーバーが受け付けない組み合わせでは作成ボタンを押せない", async () => {
    const wrapper = mountView("minesweeper");
    await clickCreateItem(wrapper, "create-human");

    const field = (key: string) =>
      document.querySelector(`[data-testid=create-option-${key}] input`) as HTMLInputElement;
    const confirm = () =>
      document.querySelector("[data-testid=create-confirm]") as HTMLButtonElement;
    expect(field("rows").value).toBe("10");
    expect(confirm().disabled).toBe(false);

    // 3×3 の盤に地雷 9 個は置けない
    for (const [key, value] of [
      ["rows", "3"],
      ["cols", "3"],
      ["mineCount", "9"],
    ] as const) {
      field(key).value = value;
      field(key).dispatchEvent(new Event("input"));
    }
    await flushPromises();
    expect(confirm().disabled).toBe(true);
    expect(document.body.textContent).toContain("他の設定と組み合わせて使えない値です");

    field("mineCount").value = "8";
    field("mineCount").dispatchEvent(new Event("input"));
    await flushPromises();
    expect(confirm().disabled).toBe(false);
    confirm().click();
    await flushPromises();
    expect(createGame).toHaveBeenCalledWith({
      type: "MINESWEEPER",
      gameOptions: { rows: 3, cols: 3, mineCount: 8 },
    });
    wrapper.unmount();
  });

  it("プライベートの部屋は、設定も乱数も無いゲームでもダイアログで確かめてから private で作る", async () => {
    const wrapper = mountView("chess");
    await clickCreateItem(wrapper, "create-private");

    expect(createGame).not.toHaveBeenCalled();
    const toggle = document.querySelector(
      "[data-testid=create-private-switch] input",
    ) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    (document.querySelector("[data-testid=create-confirm]") as HTMLElement).click();
    await flushPromises();

    expect(createGame).toHaveBeenCalledWith({ type: "CHESS", gameOptions: {}, private: true });
    expect(push).toHaveBeenCalledWith("/game/chess/room-1");
    wrapper.unmount();
  });
});

describe("RoomListView のプライベートの部屋への参加", () => {
  beforeEach(() => {
    push.mockClear();
    sessionStorage.clear();
    document.body.innerHTML = "";
  });

  it("鍵つきの部屋は PIN を聞き、6 桁でなければ進まず、入力した PIN を覚えて対局画面へ", async () => {
    const wrapper = mountView("chess");
    useRoomStore().rooms = [
      { id: "secret-room", type: "chess", playerCount: 1, private: true },
      { id: "open-room", type: "chess", playerCount: 1, private: false },
    ];
    await flushPromises();
    expect(document.querySelectorAll("[data-testid=room-private]").length).toBe(1);

    const joinButtons = wrapper.findAll("button").filter((b) => b.text().includes("参加"));
    await joinButtons[0]!.trigger("click");
    await flushPromises();
    const pin = document.querySelector("[data-testid=join-pin-input] input") as HTMLInputElement;
    expect(pin).not.toBeNull();

    const joinAsPlayer = () =>
      [...document.querySelectorAll(".v-dialog button")].find((b) =>
        b.textContent?.includes("プレイヤーとして"),
      ) as HTMLElement;
    pin.value = "12ab";
    pin.dispatchEvent(new Event("input"));
    await flushPromises();
    joinAsPlayer().click();
    await flushPromises();
    expect(push).not.toHaveBeenCalled();

    pin.value = "123456";
    pin.dispatchEvent(new Event("input"));
    await flushPromises();
    joinAsPlayer().click();
    await flushPromises();
    expect(push).toHaveBeenCalledWith({ path: "/game/chess/secret-room", query: {} });
    expect(sessionStorage.getItem("uge-room-pin:secret-room")).toBe("123456");
    wrapper.unmount();
  });
});
