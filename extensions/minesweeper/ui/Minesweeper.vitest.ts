// extensions/minesweeper/ui/Minesweeper.vitest.ts
// 画面の配線を検証する: タップ（左クリック）は「開く / 旗」のモードに従って REVEAL / FLAG を送り、
// 右クリック（長押し）はモードによらず旗。開いたマスには旗を立てず、旗のマスは開けず、観戦者は何も送らない。
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import {
  MinesweeperRuleset,
  type MinesweeperAction,
  type MinesweeperState,
} from "@engine/ext-minesweeper/rules/MinesweeperRuleset";
import { messagesFor } from "@/i18n";
import Minesweeper from "@engine/ext-minesweeper/ui/Minesweeper.vue";

function state(): MinesweeperState {
  const s = MinesweeperRuleset.getInitialState({ rows: 3, cols: 3, mineCount: 1 });
  s.status = "PLAYING";
  s.players = { "1": "me" };
  s.activePlayers = ["me"];
  return s;
}

const mountAs = (s: MinesweeperState, me: string | undefined = "me") =>
  mount(Minesweeper, {
    props: { state: s, myPlayerId: me },
    global: {
      plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
    },
  });

const sent = (wrapper: ReturnType<typeof mountAs>) =>
  (wrapper.emitted("action") ?? []).map(([a]) => a as MinesweeperAction);

const cell = (wrapper: ReturnType<typeof mountAs>, row: number, col: number) =>
  wrapper.get(`[data-row="${row}"][data-col="${col}"]`);

describe("Minesweeper.vue", () => {
  it("はじめは開くモード: タップで REVEAL、右クリックで FLAG", async () => {
    const w = mountAs(state());
    expect(w.get('[data-test="mode-reveal"]').classes()).toContain("active");
    await cell(w, 0, 0).trigger("click");
    await cell(w, 1, 2).trigger("contextmenu");
    expect(sent(w)).toEqual([
      { type: "REVEAL", row: 0, col: 0, playerId: "me" },
      { type: "FLAG", row: 1, col: 2, playerId: "me" },
    ]);
  });

  it("旗モード: タップで FLAG（旗のマスをもう一度タップして外す）。開くモードに戻すと REVEAL", async () => {
    const s = state();
    s.board[2][2].isFlagged = true;
    const w = mountAs(s);
    await w.get('[data-test="mode-flag"]').trigger("click");
    await cell(w, 0, 1).trigger("click");
    await cell(w, 2, 2).trigger("click");
    await w.get('[data-test="mode-reveal"]').trigger("click");
    await cell(w, 0, 1).trigger("click");
    expect(sent(w)).toEqual([
      { type: "FLAG", row: 0, col: 1, playerId: "me" },
      { type: "FLAG", row: 2, col: 2, playerId: "me" },
      { type: "REVEAL", row: 0, col: 1, playerId: "me" },
    ]);
  });

  it("開いたマスには旗を立てず、旗のマスは開くモードで開けない", async () => {
    const s = state();
    s.board[0][0].isRevealed = true;
    s.board[1][1].isFlagged = true;
    const w = mountAs(s);
    await cell(w, 1, 1).trigger("click");
    await cell(w, 0, 0).trigger("contextmenu");
    await w.get('[data-test="mode-flag"]').trigger("click");
    await cell(w, 0, 0).trigger("click");
    expect(sent(w)).toEqual([]);
  });

  it("観戦者にはモードの切り替えを出さず、何も送らない", async () => {
    const w = mountAs(state(), "someone");
    expect(w.find('[data-test="mode-flag"]').exists()).toBe(false);
    await cell(w, 0, 0).trigger("click");
    await cell(w, 0, 0).trigger("contextmenu");
    expect(sent(w)).toEqual([]);
  });
});
