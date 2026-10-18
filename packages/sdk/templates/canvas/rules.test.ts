// ルールのテスト。テストの道具 createTestMatch は、ビルダーが同梱しているエンジンでルールを動かし、
// サーバーと同じ経路（着席の確認 → actionSchema → isValidAction → 拒否の理由）で手を指す。
import { describe, expect, it } from "bun:test";
import { createTestMatch } from "@engine/extension-builder/testing";
import { GomokuRuleset, SIZE, lineThrough } from "./rules";

const start = () => createTestMatch(GomokuRuleset, { players: ["alice", "bob"] });

describe("GomokuRuleset", () => {
  it("黒（alice）から交互に置き、置いた所には置けない", () => {
    const match = start();
    expect(match.activePlayers).toEqual(["alice"]);
    match.act("alice", { type: "PLACE", cell: 40 });
    expect(match.activePlayers).toEqual(["bob"]);
    expect(match.tryAct("bob", { type: "PLACE", cell: 40 })).toMatchObject({
      ok: false,
      rejection: { scope: "game", code: "OCCUPIED" },
    });
  });

  it("縦・横・斜めに 5 つ並べた人の勝ちで、並んだ交点が分かる", () => {
    const match = start();
    // 黒は斜め（0, 10, 20, 30, 40）、白は右端の列
    for (let k = 0; k < 4; k++) {
      match.act("alice", { type: "PLACE", cell: k * (SIZE + 1) });
      match.act("bob", { type: "PLACE", cell: k * SIZE + 8 });
    }
    match.act("alice", { type: "PLACE", cell: 4 * (SIZE + 1) });
    expect(match.finished).toBe(true);
    expect(match.result.winnerIds).toEqual(["alice"]);
    expect(match.state.line).toEqual([0, 10, 20, 30, 40]);
  });

  it("4 つでは勝たない", () => {
    const board = Array.from({ length: SIZE * SIZE }, (_, i) => (i < 4 ? ("1" as const) : null));
    expect(lineThrough(board, 0)).toEqual([]);
  });

  it("投了すると相手の勝ち", () => {
    expect(start().act("alice", { type: "RESIGN" }).result.winnerIds).toEqual(["bob"]);
  });

  it("最後まで遊べて、リプレイで同じ展開になる", () => {
    const match = start().playRandom();
    expect(match.finished).toBe(true);
    match.verifyReplay();
  });
});
