// 対局画面の右の欄: 折りたためる項目と、チャットの開閉・閉じている間に届いた件数
import { describe, it, expect, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import SidebarSection from "@/components/game/SidebarSection.vue";
import ChatPanel from "@/components/ChatPanel.vue";

const vuetify = createVuetify({ components, directives });

const section = (props: Record<string, unknown>) =>
  mount(SidebarSection, {
    props: { title: "Players", storageKey: "players", ...props },
    slots: { default: '<div class="body-content">alice</div>' },
    global: { plugins: [vuetify] },
  });

const isShown = (el: Element) => (el as HTMLElement).style.display !== "none";

beforeEach(() => {
  localStorage.clear();
});

describe("SidebarSection", () => {
  it("既定の開閉で始まり、見出しを押すと開閉する。badge を出す", async () => {
    const wrapper = section({ badge: 3 });
    const body = wrapper.find(".section-body");
    expect(isShown(body.element)).toBe(true);
    expect(wrapper.find(".section-badge").text()).toBe("3");
    const header = wrapper.find('[data-test="sidebar-toggle-players"]');
    expect(header.attributes("aria-expanded")).toBe("true");
    await header.trigger("click");
    expect(header.attributes("aria-expanded")).toBe("false");
    expect(isShown(wrapper.find(".section-body").element)).toBe(false);
  });

  it("defaultOpen: false なら閉じて始まる", () => {
    const wrapper = section({ storageKey: "provably-fair", defaultOpen: false });
    expect(isShown(wrapper.find(".section-body").element)).toBe(false);
  });

  it("開閉を覚え、次に開いたときに使う（キーごと）", async () => {
    const first = section({});
    await first.find("button").trigger("click");
    first.unmount();
    expect(isShown(section({}).find(".section-body").element)).toBe(false);
    // 別のキーは既定のまま
    expect(isShown(section({ storageKey: "debug" }).find(".section-body").element)).toBe(true);
  });
});

describe("ChatPanel の開閉", () => {
  const message = (text: string) => ({
    userId: "bob",
    message: text,
    channel: "public" as const,
    timestamp: "2026-10-19T00:00:00.000Z",
  });
  const chat = (open: boolean, messages = [message("hi")]) =>
    mount(ChatPanel, {
      props: { messages, isPlayer: true, myPlayerId: "alice", players: ["alice", "bob"], open },
      global: { plugins: [vuetify] },
    });

  it("見出しを押すと update:open を出し、閉じているとメッセージと入力欄を隠す", async () => {
    const wrapper = chat(true);
    expect(isShown(wrapper.find(".chat-messages").element)).toBe(true);
    await wrapper.find('[data-test="chat-toggle"]').trigger("click");
    expect(wrapper.emitted("update:open")).toEqual([[false]]);

    const closed = chat(false);
    expect(isShown(closed.find(".chat-messages").element)).toBe(false);
    expect(isShown(closed.find(".chat-input-area").element)).toBe(false);
    expect(closed.find(".channel-toggle").exists()).toBe(false);
  });

  it("閉じている間に届いた件数を出し、開くと消える", async () => {
    const wrapper = chat(false);
    expect(wrapper.find('[data-test="chat-unread"]').exists()).toBe(false);
    await wrapper.setProps({ messages: [message("hi"), message("a"), message("b")] });
    expect(wrapper.find('[data-test="chat-unread"]').text()).toBe("2");
    await wrapper.setProps({ open: true });
    await nextTick();
    expect(wrapper.find('[data-test="chat-unread"]').exists()).toBe(false);
    await wrapper.setProps({ open: false });
    expect(wrapper.find('[data-test="chat-unread"]').exists()).toBe(false);
  });
});
