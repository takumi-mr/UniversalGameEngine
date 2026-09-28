// 部屋作成の seed 入力: 乱数を使うゲームはクイック作成でも seed を聞いてから作り、
// 使わないゲーム（リバーシ等）は聞かずにすぐ作る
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

  it("乱数を使わないゲームは seed を聞かずにすぐ作る", async () => {
    const wrapper = mountView("reversi");
    await clickCreateItem(wrapper, "create-human");

    expect(document.querySelector("[data-testid=create-seed-input]")).toBeNull();
    expect(createGame).toHaveBeenCalledWith({ type: "REVERSI", gameOptions: {} });
    wrapper.unmount();
  });
});
