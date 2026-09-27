// SDK の拡張機能の雛形（packages/sdk/templates/game-extension）を、ホストが扱えることの確認。
// 拡張機能から画面の定義を取り出し、盤面コンポーネントを GameBoardProps でマウントして action を受け取る。
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { getExtensionUI } from "@engine/sdk/ui";
import extension from "@engine/sdk/templates/game-extension/index";
import type { NimState } from "@engine/sdk/templates/game-extension/rules";

const state = (over: Partial<NimState> = {}): NimState => ({
  ...extension.ruleset.getInitialState({ stones: 2 }),
  status: "PLAYING",
  players: { "1": "alice", "2": "bob" },
  activePlayers: ["alice"],
  ...over,
});

describe("拡張機能の雛形", () => {
  it("ui から GameUIDefinition を取り出せる", () => {
    const ui = getExtensionUI(extension);
    expect(ui?.type).toBe("nim_template");
    expect(ui?.category).toBe("Puzzles");
  });

  it("盤面は合法手だけを押せて、押すと action を発行する", async () => {
    const { default: Board } = await getExtensionUI(extension)!.component!();
    const wrapper = mount(Board, { props: { state: state(), myPlayerId: "alice", gameId: "g1" } });
    const buttons = wrapper.findAll("button");
    // 残り 2 個なので「3 個取る」は押せない
    expect(buttons.map((b) => b.attributes("disabled") === undefined)).toEqual([
      true,
      true,
      false,
      true,
    ]);
    await buttons[1]!.trigger("click");
    expect(wrapper.emitted("action")).toEqual([[{ type: "TAKE", count: 2, playerId: "alice" }]]);
  });

  it("観戦者には操作ボタンを出さない", async () => {
    const { default: Board } = await getExtensionUI(extension)!.component!();
    const wrapper = mount(Board, { props: { state: state(), myPlayerId: "SPECTATOR" } });
    expect(wrapper.findAll("button")).toHaveLength(0);
    expect(wrapper.text()).toContain("観戦中");
  });

  it("効果音の定義を読み込める", async () => {
    const { default: sound } = await getExtensionUI(extension)!.sound!();
    expect(Object.keys(sound.se)).toEqual(["take"]);
  });
});
