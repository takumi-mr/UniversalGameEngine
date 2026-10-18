// ルールのテスト。テストの道具 createTestMatch は、ビルダーが同梱しているエンジンでルールを動かし、
// サーバーと同じ経路（着席の確認 → actionSchema → isValidAction → 拒否の理由）で手を指す。
// 状態は凍結されるので、reduce が state を書き換えるとここで落ちる。
import { describe, expect, it } from "bun:test";
import { createTestMatch } from "@engine/extension-builder/testing";
import { NimRuleset } from "./rules";

const start = () =>
  createTestMatch(NimRuleset, { players: ["alice", "bob"], options: { stones: 5 } });

describe("NimRuleset", () => {
  it("手番の人だけが取れる", () => {
    const match = start();
    const [first] = match.activePlayers;
    const other = first === "alice" ? "bob" : "alice";
    expect(match.tryAct(other, { type: "TAKE", count: 1 })).toMatchObject({
      ok: false,
      rejection: { code: "NOT_YOUR_TURN" },
    });
    match.act(first!, { type: "TAKE", count: 2 });
    expect(match.state.stones).toBe(3);
  });

  it("4 個以上は取れない（actionSchema が落とす）", () => {
    const match = start();
    expect(match.tryAct(match.activePlayers[0]!, { type: "TAKE", count: 4 })).toMatchObject({
      ok: false,
      rejection: { code: "MALFORMED" },
    });
  });

  it("残りより多くは取れず、拒否の理由（explainInvalidAction）が返る", () => {
    const match = start();
    match.act(match.activePlayers[0]!, { type: "TAKE", count: 3 });
    match.act(match.activePlayers[0]!, { type: "TAKE", count: 1 });
    expect(match.tryAct(match.activePlayers[0]!, { type: "TAKE", count: 3 })).toMatchObject({
      ok: false,
      rejection: { scope: "game", code: "TOO_MANY", params: { stones: 1 } },
    });
  });

  it("最後の石を取った人が勝つ", () => {
    const match = start();
    match.act(match.activePlayers[0]!, { type: "TAKE", count: 3 });
    const last = match.activePlayers[0]!;
    match.act(last, { type: "TAKE", count: 2 });
    expect(match.finished).toBe(true);
    expect(match.result.winnerIds).toEqual([last]);
  });

  it("投了すると相手の勝ち", () => {
    const match = start().act("alice", { type: "RESIGN" });
    expect(match.result.winnerIds).toEqual(["bob"]);
  });

  it("最後まで遊べて、リプレイで同じ展開になる", () => {
    const match = start().playRandom();
    expect(match.finished).toBe(true);
    expect(match.result.winnerIds).toHaveLength(1);
    match.verifyReplay();
  });
});
