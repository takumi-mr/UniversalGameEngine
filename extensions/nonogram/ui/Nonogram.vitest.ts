// extensions/nonogram/ui/Nonogram.vitest.ts
// 画面の配線を検証する: 問題を選ぶ画面（難易度ごとの問題とおまかせ）→ SELECT_PUZZLE、
// マスを押すと MARK（左で塗る・右で ×・道具の切り替え）、解けたら題名と「次の問題へ」、観戦者は何も送らない。
import { describe, it, expect, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import {
  createNonogramRuleset,
  type NonogramAction,
  type NonogramState,
} from "@engine/ext-nonogram/rules/NonogramRuleset";
import { NONOGRAM_CATALOG } from "@engine/ext-nonogram/puzzles/catalog";
import { messagesFor } from "@/i18n";
import Nonogram from "@engine/ext-nonogram/ui/Nonogram.vue";

const ruleset = createNonogramRuleset(NONOGRAM_CATALOG);

function state(puzzleId?: string, grid?: string[]): NonogramState {
  const s = ruleset.getInitialState(puzzleId ? { puzzleId } : {});
  s.status = "PLAYING";
  s.players = { "1": "me" };
  s.activePlayers = ["me"];
  if (grid) s.grid = grid;
  return s;
}

const mountAs = (s: NonogramState, me: string | undefined = "me") =>
  mount(Nonogram, {
    props: { state: s, myPlayerId: me },
    global: {
      plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
    },
  });

const sent = (wrapper: ReturnType<typeof mountAs>) =>
  (wrapper.emitted("action") ?? []).map(([a]) => a as NonogramAction);

const cell = (wrapper: ReturnType<typeof mountAs>, row: number, col: number) =>
  wrapper.get(`[data-row="${row}"][data-col="${col}"]`);

async function click(wrapper: ReturnType<typeof mountAs>, row: number, col: number, button = 0) {
  await cell(wrapper, row, col).trigger("pointerdown", { button });
  window.dispatchEvent(new Event("pointerup"));
  await wrapper.vm.$nextTick();
}

beforeEach(() => localStorage.clear());

describe("Nonogram.vue", () => {
  it("問題を選ぶ画面: 難易度ごとに問題とおまかせが並び、押すと SELECT_PUZZLE", async () => {
    const w = mountAs(state());
    expect(w.findAll("[data-tier]").map((t) => t.attributes("data-tier"))).toEqual(
      NONOGRAM_CATALOG.tiers.map((t) => t.id),
    );
    // まだ解いていない問題は名前を伏せる
    expect(w.get('[data-puzzle="heart"]').text()).toContain("？？？");
    await w.get('[data-puzzle="random:hard"]').trigger("click");
    await w.get('[data-puzzle="heart"]').trigger("click");
    expect(sent(w)).toEqual([
      { type: "SELECT_PUZZLE", puzzleId: "random:hard", playerId: "me" },
      { type: "SELECT_PUZZLE", puzzleId: "heart", playerId: "me" },
    ]);
  });

  it("この部屋で解いた問題は絵と名前が出る", () => {
    const s = state();
    s.cleared = ["heart"];
    const w = mountAs(s);
    expect(w.get('[data-puzzle="heart"]').text()).toContain("ハート");
    expect(w.get('[data-puzzle="heart"] svg path').attributes("d")).toContain("M1 0h1v1h-1z");
  });

  it("盤面: ヒントを出し、左で塗る・右で ×・道具を切り替えると左でも ×", async () => {
    const w = mountAs(state("heart"));
    // 1 列目のヒントは 2、1 行目は 1 1
    expect(w.findAll(".col-clue")[0]!.text()).toBe("2");
    expect(w.findAll(".row-clue")[0]!.text()).toBe("11");

    await click(w, 1, 0);
    await click(w, 0, 0, 2);
    await w.get('[data-test="tool-cross"]').trigger("click");
    await click(w, 4, 0);
    expect(sent(w)).toEqual([
      { type: "MARK", cells: [{ row: 1, col: 0 }], mark: "fill", playerId: "me" },
      { type: "MARK", cells: [{ row: 0, col: 0 }], mark: "cross", playerId: "me" },
      { type: "MARK", cells: [{ row: 4, col: 0 }], mark: "cross", playerId: "me" },
    ]);
  });

  it("塗ってあるマスを押すと消す。やり直すで RESET", async () => {
    const w = mountAs(state("heart", ["#....", ".....", ".....", ".....", "....."]));
    await click(w, 0, 0);
    await w.get('[data-test="reset"]').trigger("click");
    expect(sent(w)).toEqual([
      { type: "MARK", cells: [{ row: 0, col: 0 }], mark: "clear", playerId: "me" },
      { type: "RESET", playerId: "me" },
    ]);
  });

  it("解けたら題名を出し、次の問題へで次の問題を選ぶ", async () => {
    const s = state("heart", [".#.#.", "#####", "#####", ".###.", "..#.."]);
    s.solved = true;
    const w = mountAs(s);
    expect(w.get('[data-test="solved"]').text()).toContain("ハート");
    await click(w, 0, 0);
    await w.get('[data-test="next"]').trigger("click");
    expect(sent(w)).toEqual([{ type: "SELECT_PUZZLE", puzzleId: "mushroom", playerId: "me" }]);
  });

  it("観戦者は何も送らない", async () => {
    const w = mountAs(state("heart"), "someone");
    await click(w, 1, 0);
    expect(sent(w)).toEqual([]);
  });
});
