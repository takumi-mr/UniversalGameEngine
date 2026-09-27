import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import type { GameCatalogEntry } from "@/games/registry";
import GameIcon from "@/components/GameIcon.vue";
import GameCardBackground from "@/components/GameCardBackground.vue";

const entries = new Map<string, Partial<GameCatalogEntry>>();
vi.mock("@/games/registry", () => ({
  getGameCatalogEntry: (type: string) => entries.get(type),
}));

beforeEach(() => entries.clear());

describe("GameIcon", () => {
  it("icon が無ければ emoji を出す", () => {
    entries.set("nim", { type: "nim", name: "Nim", emoji: "🪨" });
    const wrapper = mount(GameIcon, { props: { type: "nim" } });
    expect(wrapper.find("[data-testid=game-icon-img]").exists()).toBe(false);
    expect(wrapper.text()).toBe("🪨");
  });

  it("知らないゲームは既定の emoji", () => {
    const wrapper = mount(GameIcon, { props: { type: "unknown" } });
    expect(wrapper.text()).toBe("🎮");
  });

  it("icon（遅延ロード）があれば読み込んで画像を出す。type は大文字でも引ける", async () => {
    entries.set("nim", {
      type: "nim",
      name: "Nim",
      emoji: "🪨",
      icon: () => Promise.resolve({ default: "/nim.png" }),
    });
    const wrapper = mount(GameIcon, { props: { type: "NIM", size: "48px" } });
    await flushPromises();
    const img = wrapper.find("[data-testid=game-icon-img]");
    expect(img.attributes("src")).toBe("/nim.png");
    expect(img.attributes("alt")).toBe("Nim");
    expect(img.attributes("style")).toContain("width: 48px");
  });

  it("画像が読み込めなければ emoji に戻す", async () => {
    entries.set("nim", { type: "nim", name: "Nim", emoji: "🪨", icon: "/broken.png" });
    const wrapper = mount(GameIcon, { props: { type: "nim" } });
    await wrapper.find("[data-testid=game-icon-img]").trigger("error");
    expect(wrapper.find("[data-testid=game-icon-img]").exists()).toBe(false);
    expect(wrapper.text()).toBe("🪨");
  });
});

describe("GameCardBackground", () => {
  it("背景画像を敷き、読み込めなければ消す", async () => {
    const wrapper = mount(GameCardBackground, { props: { image: "/bg.png" } });
    const img = wrapper.find("[data-testid=game-card-bg] img");
    expect(img.attributes("src")).toBe("/bg.png");
    await img.trigger("error");
    expect(wrapper.find("[data-testid=game-card-bg]").exists()).toBe(false);
  });
});
