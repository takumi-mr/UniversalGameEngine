// SDK の拡張機能の雛形（packages/sdk/templates/game-extension）を、ホストが扱えることの確認。
// 拡張機能から画面の定義を取り出し、盤面をホストと同じ契約（GameBoard の mount / update / unmount）で載せて action を受け取る。
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick } from "vue";
import { createI18n } from "vue-i18n";
import {
  getExtensionUI,
  type AnyGameBoard,
  type GameMessages,
  type MountedBoard,
} from "@engine/sdk/ui";
import type { VueBoardIntegration } from "@engine/sdk/ui/vueBoard";
import extension from "@engine/sdk/templates/game-extension/index";
import type { NimState } from "@engine/sdk/templates/game-extension/rules";
import { gameHost } from "@/gameHost";

const state = (over: Partial<NimState> = {}): NimState => ({
  ...extension.ruleset.getInitialState({ stones: 2 }),
  status: "PLAYING",
  players: { "1": "alice", "2": "bob" },
  activePlayers: ["alice"],
  ...over,
});

async function loadBoard(): Promise<AnyGameBoard> {
  return (await getExtensionUI(extension)!.board!()).default;
}

/**
 * ホスト（GameBoardHost）と同じく、盤面にはホストの appContext を渡す。雛形の盤面は文言をホストの vue-i18n で読むので、
 * 拡張機能の文言を games.<type> の下に取り込んだ i18n を入れておく
 */
function hostVue(): VueBoardIntegration {
  const messages = getExtensionUI(extension)!.messages as Record<string, GameMessages>;
  const app = createApp({});
  app.use(
    createI18n({
      legacy: false,
      locale: "ja",
      fallbackLocale: "en",
      messages: {
        ja: { games: { [extension.type]: messages.ja } },
        en: { games: { [extension.type]: messages.en } },
      },
    }),
  );
  return { appContext: app._context };
}

let mounted: MountedBoard<NimState> | null = null;
let el: HTMLElement;

async function mountBoard(props: { state: NimState; myPlayerId?: string }) {
  el = document.createElement("div");
  document.body.appendChild(el);
  const send = vi.fn();
  const board = await loadBoard();
  mounted = board.mount(el, { props, send, host: gameHost, integrations: { vue: hostVue() } });
  return { send };
}

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  el?.remove();
});

describe("拡張機能の雛形", () => {
  it("ui から GameUIDefinition を取り出せる", () => {
    const ui = getExtensionUI(extension);
    expect(ui?.type).toBe("nim_template");
    expect(ui?.category).toBe("Puzzles");
  });

  it("盤面は合法手だけを押せて、押すと ctx.send にアクションが届く", async () => {
    const { send } = await mountBoard({ state: state(), myPlayerId: "alice" });
    const buttons = [...el.querySelectorAll("button")];
    // 残り 2 個なので「3 個取る」は押せない
    expect(buttons.map((b) => !b.disabled)).toEqual([true, true, false, true]);
    buttons[1]!.click();
    expect(send).toHaveBeenCalledWith({ type: "TAKE", count: 2, playerId: "alice" });
  });

  it("update で渡した props に追従する", async () => {
    await mountBoard({ state: state(), myPlayerId: "alice" });
    expect(el.textContent).toContain("あなたの番です");
    mounted!.update({ state: state({ activePlayers: ["bob"] }), myPlayerId: "alice" });
    await nextTick();
    expect(el.textContent).toContain("相手の番です");
    mounted!.update({ state: state(), myPlayerId: "SPECTATOR" });
    await nextTick();
    expect(el.querySelectorAll("button")).toHaveLength(0);
    expect(el.textContent).toContain("観戦中");
  });

  it("unmount で盤面を片付ける", async () => {
    await mountBoard({ state: state(), myPlayerId: "alice" });
    expect(el.children.length).toBeGreaterThan(0);
    mounted!.unmount();
    mounted = null;
    expect(el.innerHTML).toBe("");
  });

  it("効果音の定義を読み込める", async () => {
    const { default: sound } = await getExtensionUI(extension)!.sound!();
    expect(Object.keys(sound.se)).toEqual(["take"]);
  });
});
