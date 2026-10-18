// ルールのテスト。テストの道具 createTestMatch は、ビルダーが同梱しているエンジンでルールを動かし、
// サーバーと同じ経路（着席の確認 → actionSchema → isValidAction → 拒否の理由）で手を指す。
// 部屋は終わらない（解いたら次のステージへ）ので、playRandom ではなく手を指して確かめる。
import { describe, expect, it } from "bun:test";
import { createTestMatch } from "@engine/extension-builder/testing";
import { createSlideRuleset, slideTo, type SlideStageDef } from "./rules";

const STAGES: SlideStageDef[] = [
  { id: "one", tier: "easy", par: 1, rows: ["#####", "#o.x#", "#####"] },
  // 2 段目は 1 手目で右へ滑り（(3,1) で止まる）、2 手目で下へ（的の (3,3)）
  { id: "two", tier: "easy", par: 2, rows: ["#####", "#o..#", "#.#.#", "#..x#", "#####"] },
];
const ruleset = createSlideRuleset(STAGES);
const start = (stageId?: string) =>
  createTestMatch(ruleset, { players: ["solo"], options: stageId ? { stageId } : {} });

describe("SlideRuleset", () => {
  it("最初のステージから始まり、石は壁に当たるまで滑る", () => {
    const match = start();
    expect(match.state.stage?.id).toBe("one");
    // 幅 5: (1,1) = 6、(3,1) = 8
    expect(slideTo(match.state.stage!, match.state.stones, 6, 1, 0)).toBe(8);
    expect(match.tryAct("solo", { type: "MOVE", from: 6, to: 7 })).toMatchObject({ ok: false });
    match.act("solo", { type: "MOVE", from: 6, to: 8 });
    expect(match.state).toMatchObject({ solved: true, moves: 1, cleared: { one: 3 } });
  });

  it("解いた後は動かせず、理由が返る。次のステージを選べる", () => {
    const match = start().act("solo", { type: "MOVE", from: 6, to: 8 });
    expect(match.tryAct("solo", { type: "MOVE", from: 8, to: 6 })).toMatchObject({
      ok: false,
      rejection: { scope: "game", code: "ALREADY_SOLVED" },
    });
    match.act("solo", { type: "SELECT", stageId: "two" });
    expect(match.state).toMatchObject({ solved: false, moves: 0, cleared: { one: 3 } });
  });

  it("一手戻す・やり直す", () => {
    const match = start("two");
    match.act("solo", { type: "MOVE", from: 6, to: 8 });
    match.act("solo", { type: "UNDO" });
    expect(match.state).toMatchObject({ stones: [6], moves: 0 });
    match.act("solo", { type: "MOVE", from: 6, to: 16 });
    match.act("solo", { type: "RESET" });
    expect(match.state).toMatchObject({ stones: [6], moves: 0, past: [] });
  });

  it("知らないステージは選べず、部屋は終わらない。リプレイで同じ展開になる", () => {
    const match = start("two");
    expect(match.tryAct("solo", { type: "SELECT", stageId: "nope" })).toMatchObject({ ok: false });
    match.act("solo", { type: "MOVE", from: 6, to: 8 });
    match.act("solo", { type: "MOVE", from: 8, to: 18 });
    expect(match.state.solved).toBe(true);
    expect(match.finished).toBe(false);
    match.verifyReplay();
  });
});
