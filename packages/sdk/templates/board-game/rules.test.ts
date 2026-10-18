// ルールのテスト。テストの道具 createTestMatch は、ビルダーが同梱しているエンジンでルールを動かし、
// サーバーと同じ経路（着席の確認 → actionSchema → isValidAction → 拒否の理由）で手を指す。
// 途中の局面は engine.loadState で読み込ませて作る。
import { describe, expect, it } from "bun:test";
import { createTestMatch } from "@engine/extension-builder/testing";
import { BreakthroughRuleset, CELLS, type BreakthroughSeat, type BreakthroughState } from "./rules";

const start = () => createTestMatch(BreakthroughRuleset, { players: ["alice", "bob"] });

/** 指定のマスにだけ駒を置いた局面を読み込ませる（index = y * 6 + x。alice = "1" は下から上へ） */
const withBoard = (pieces: Partial<Record<number, BreakthroughSeat>>) => {
  const match = start();
  const state: BreakthroughState = {
    ...match.state,
    board: Array.from({ length: CELLS }, (_, i) => pieces[i] ?? null),
  };
  match.engine.loadState(state);
  return match;
};

describe("BreakthroughRuleset", () => {
  it("先手は席 1（alice）で、前か斜め前に 1 マス進める", () => {
    const match = start();
    expect(match.activePlayers).toEqual(["alice"]);
    // 一番前の列（y = 4）の駒は 3 方向、端の駒は 2 方向、後ろの列は前が詰まっていて斜めにも進めない
    expect(match.legalActions("alice")).toHaveLength(4 * 3 + 2 * 2);
    match.act("alice", { type: "MOVE", from: 25, to: 19 });
    expect(match.activePlayers).toEqual(["bob"]);
  });

  it("後ろへは動けず、真っすぐ前の駒は取れない", () => {
    const match = withBoard({ 14: "1", 8: "2", 0: "2" });
    expect(match.tryAct("alice", { type: "MOVE", from: 14, to: 20 })).toMatchObject({ ok: false });
    expect(match.tryAct("alice", { type: "MOVE", from: 14, to: 8 })).toMatchObject({
      ok: false,
      rejection: { scope: "game", code: "BLOCKED" },
    });
  });

  it("斜め前の駒を取れる", () => {
    const match = withBoard({ 14: "1", 30: "1", 9: "2", 5: "2" });
    match.act("alice", { type: "MOVE", from: 14, to: 9 });
    expect(match.state.board[9]).toBe("1");
    expect(match.state.lastMove).toMatchObject({ captured: true });
  });

  it("一番奥の列に着いた人の勝ち", () => {
    const match = withBoard({ 9: "1", 30: "1", 35: "2" });
    match.act("alice", { type: "MOVE", from: 9, to: 3 });
    expect(match.finished).toBe(true);
    expect(match.result.winnerIds).toEqual(["alice"]);
  });

  it("相手の駒を全部取った人の勝ち", () => {
    const match = withBoard({ 14: "1", 9: "2" });
    match.act("alice", { type: "MOVE", from: 14, to: 9 });
    expect(match.result.winnerIds).toEqual(["alice"]);
  });

  it("投了すると相手の勝ち", () => {
    const match = start().act("bob", { type: "RESIGN" });
    expect(match.result.winnerIds).toEqual(["alice"]);
  });

  it("最後まで遊べて、リプレイで同じ展開になる", () => {
    const match = start().playRandom();
    expect(match.finished).toBe(true);
    expect(match.result.winnerIds).toHaveLength(1);
    match.verifyReplay();
  });
});
