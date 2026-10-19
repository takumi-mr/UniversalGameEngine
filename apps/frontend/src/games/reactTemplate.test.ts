// SDK の React の雛形（packages/sdk/templates/react）を、ホストが Vue の盤面と同じ契約（GameBoard の mount / update / unmount）で
// 載せられることの確認。React の盤面はホストの Vue を使わず、文言は ctx.i18n（BoardI18n）で読む
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "react";
import {
  getExtensionUI,
  type AnyGameBoard,
  type GameMessages,
  type MountedBoard,
} from "@engine/sdk/ui";
import type { BoardI18n } from "@engine/sdk/ui/board";
import extension from "@engine/sdk/templates/react/index";
import type { BreakthroughAction, BreakthroughState } from "@engine/sdk/templates/react/rules";
import { gameHost } from "@/gameHost";

beforeAll(() => {
  // React の act() をテストで使う合図
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const state = (over: Partial<BreakthroughState> = {}): BreakthroughState => ({
  ...extension.ruleset.getInitialState(),
  status: "PLAYING",
  players: { "1": "alice", "2": "bob" },
  activePlayers: ["alice"],
  ...over,
});

/** ホストの文言（BoardI18n）の代わり。拡張機能の messages から引き、言語を切り替えられる */
function fakeI18n() {
  const messages = getExtensionUI(extension)!.messages as Record<string, GameMessages>;
  const listeners = new Set<() => void>();
  let locale = "ja";
  const lookup = (key: string): string => {
    const path = key.replace(`games.${extension.type}.`, "").split(".");
    let node: unknown = messages[locale];
    for (const part of path) node = (node as Record<string, unknown> | undefined)?.[part];
    return typeof node === "string" ? node : key;
  };
  const i18n: BoardI18n = {
    get locale() {
      return locale;
    },
    t: (key) => lookup(key),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    i18n,
    listeners,
    setLocale(next: string) {
      locale = next;
      for (const l of listeners) l();
    },
  };
}

let mounted: MountedBoard<BreakthroughState> | null = null;
let el: HTMLElement;

async function mountBoard(props: { state: BreakthroughState; myPlayerId?: string }) {
  el = document.createElement("div");
  document.body.appendChild(el);
  const send = vi.fn();
  const i18n = fakeI18n();
  const board = (await getExtensionUI(extension)!.board!()).default as AnyGameBoard;
  await act(async () => {
    mounted = board.mount(el, { props, send, host: gameHost, i18n: i18n.i18n, integrations: {} });
  });
  return { send, i18n };
}

const cell = (index: number) =>
  el.querySelector<HTMLButtonElement>(`[aria-label="${index % 6},${Math.floor(index / 6)}"]`)!;
const click = (target: HTMLElement) => act(async () => target.click());
const update = (props: { state: BreakthroughState; myPlayerId?: string }) =>
  act(async () => mounted!.update(props));

afterEach(async () => {
  if (mounted) await act(async () => mounted!.unmount());
  mounted = null;
  el?.remove();
});

describe("React の雛形", () => {
  it("駒を選ぶと行き先が光り、行き先を押すと ctx.send に playerId 付きの手が届く", async () => {
    const { send } = await mountBoard({ state: state(), myPlayerId: "alice" });
    expect(el.textContent).toContain("あなたの番です");
    // 席 "1" の駒は下の 2 列（y = 4, 5）。(1,4) = 25 を選ぶ → (1,3) = 19 などが行き先
    await click(cell(25));
    expect(cell(25).className).toContain("breakthrough-selected");
    expect(cell(19).className).toContain("breakthrough-target");
    expect(cell(13).className).not.toContain("breakthrough-target");
    await click(cell(19));
    expect(send).toHaveBeenCalledWith({ type: "MOVE", from: 25, to: 19, playerId: "alice" });
    expect(cell(25).className).not.toContain("breakthrough-selected");
  });

  it("相手の駒・手番でないときは選べず、送らない", async () => {
    const { send } = await mountBoard({
      state: state({ activePlayers: ["bob"] }),
      myPlayerId: "alice",
    });
    expect(el.textContent).toContain("相手の番です");
    await click(cell(25));
    await click(cell(19));
    expect(send).not.toHaveBeenCalled();
  });

  it("update で渡した props に追従し、観戦者には投了ボタンを出さない", async () => {
    await mountBoard({ state: state(), myPlayerId: "alice" });
    expect(el.querySelector(".breakthrough-resign")).not.toBeNull();
    await update({ state: state(), myPlayerId: "SPECTATOR" });
    expect(el.textContent).toContain("観戦中");
    expect(el.querySelector(".breakthrough-resign")).toBeNull();
  });

  it("投了は観戦者でなければ送る", async () => {
    const { send } = await mountBoard({ state: state(), myPlayerId: "alice" });
    await click(el.querySelector<HTMLButtonElement>(".breakthrough-resign")!);
    expect(send).toHaveBeenCalledWith({ type: "RESIGN", playerId: "alice" });
  });

  it("言語が変わると描き直し、unmount で片付けて言語の監視も外す", async () => {
    const { i18n } = await mountBoard({ state: state(), myPlayerId: "alice" });
    expect(i18n.listeners.size).toBe(1);
    await act(async () => i18n.setLocale("en"));
    expect(el.textContent).toContain("Your turn");
    await act(async () => mounted!.unmount());
    mounted = null;
    expect(el.innerHTML).toBe("");
    expect(i18n.listeners.size).toBe(0);
  });

  it("おすすめの手（hint）の移動元と行き先を光らせる", async () => {
    const hint: BreakthroughAction = { type: "MOVE", from: 25, to: 19, playerId: "alice" };
    await mountBoard({ state: state(), myPlayerId: "alice" });
    await act(async () =>
      mounted!.update({
        state: state(),
        myPlayerId: "alice",
        hint,
      }),
    );
    expect(cell(25).className).toContain("breakthrough-hint");
    expect(cell(19).className).toContain("breakthrough-hint");
  });
});
