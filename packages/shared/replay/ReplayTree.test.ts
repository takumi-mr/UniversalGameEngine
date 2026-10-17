import { describe, expect, test } from "bun:test";
import type { GameRecord } from "@engine/sdk";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import type { TicTacToeAction, TicTacToeState } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { ReplayTree, actionKey } from "@engine/shared/replay/ReplayTree";

type Record_ = GameRecord<TicTacToeState, TicTacToeAction>;

/** p1 が 0,1,2 の上段をそろえて勝つ対局を記録にする */
function finishedRecord(): Record_ {
  const engine = new UniversalEngine(TicTacToeRuleset, { clientSeed: "c", serverSeed: "s" });
  engine.dispatch({ type: "JOIN", playerId: "p1" });
  engine.dispatch({ type: "JOIN", playerId: "p2" });
  engine.dispatch({ type: "START" });
  for (const [p, index] of [
    ["p1", 0],
    ["p2", 3],
    ["p1", 1],
    ["p2", 4],
    ["p1", 2],
  ] as const) {
    expect(engine.dispatch({ type: "PLACE", index, playerId: p })).toBe(true);
  }
  expect(engine.getState().status).toBe("FINISHED");
  return engine.getGameRecord("g1");
}

describe("ReplayTree", () => {
  test("本線を最後までたどり、終局の局面に着く", () => {
    const record = finishedRecord();
    const tree = new ReplayTree(TicTacToeRuleset, record);
    expect(tree.mainline.length).toBe(record.actions.length + 1);
    const last = tree.node(tree.mainline[tree.mainline.length - 1]);
    expect(last.state.status).toBe("FINISHED");
    expect(tree.isFinished(last.id)).toBe(true);
    expect(tree.node(tree.rootId).state.status).toBe("WAITING");
  });

  test("途中の局面から別の手を指すと分岐ができ、本線は変わらない", () => {
    const record = finishedRecord();
    const tree = new ReplayTree(TicTacToeRuleset, record);
    // 本線: ... p1:0, p2:3 の後（JOIN,JOIN,START,PLACE,PLACE で 5 手目）
    const at = tree.mainline[5];
    const before = tree.node(at).state;
    expect(tree.actors(at)).toEqual(["p1"]);
    const legal = tree.legalActions(at, "p1");
    expect(legal.some((a) => a.index === 1)).toBe(true);

    const res = tree.play(at, { type: "PLACE", index: 5, playerId: "p1" });
    expect(res.ok).toBe(true);
    expect(res.node?.mainline).toBe(false);
    expect(res.node?.state.board[5]).toBe(1);
    expect(tree.node(at).state).toEqual(before);
    expect(tree.children(at).length).toBe(2);
  });

  test("同じ手は子を増やさず、不正な手・終局後の手は拒否する", () => {
    const tree = new ReplayTree(TicTacToeRuleset, finishedRecord());
    const at = tree.mainline[5];
    const a = tree.play(at, { type: "PLACE", index: 5, playerId: "p1" });
    const b = tree.play(at, { type: "PLACE", index: 5, playerId: "p1", timestamp: 9 });
    expect(b.existing).toBe(true);
    expect(b.node?.id).toBe(a.node?.id);
    // 埋まっているマス・手番でない人
    expect(tree.play(at, { type: "PLACE", index: 0, playerId: "p1" }).ok).toBe(false);
    expect(tree.play(at, { type: "PLACE", index: 6, playerId: "p2" }).ok).toBe(false);
    const end = tree.mainline[tree.mainline.length - 1];
    expect(tree.play(end, { type: "PLACE", index: 8, playerId: "p2" }).ok).toBe(false);
  });

  test("分岐を最後まで指して決着させ、保存・復元で同じ局面に戻る", () => {
    const tree = new ReplayTree(TicTacToeRuleset, finishedRecord());
    let id = tree.mainline[5];
    for (const [p, index] of [
      ["p1", 6],
      ["p2", 5],
      ["p1", 2],
      ["p2", 8],
    ] as const) {
      const r = tree.play(id, { type: "PLACE", index, playerId: p });
      expect(r.ok).toBe(true);
      id = r.node!.id;
    }
    const json = JSON.parse(JSON.stringify(tree.toJSON()));
    expect(json.branches.length).toBe(4);

    const again = new ReplayTree(TicTacToeRuleset, finishedRecord());
    expect(again.restore(json)).toEqual({ restored: 4, skipped: 0 });
    const end = again.path(id).at(-1)!;
    expect(end.state.board).toEqual(tree.node(id).state.board);
    expect(end.depth).toBe(tree.node(id).depth);
  });

  test("本線の長さが違う保存は読み込まない", () => {
    const tree = new ReplayTree(TicTacToeRuleset, finishedRecord());
    expect(tree.restore({ mainlineLength: 99, branches: [] })).toEqual({ restored: 0, skipped: 0 });
  });

  test("actionKey はキーの順序と playerId / timestamp に依らない", () => {
    expect(actionKey({ type: "X", a: 1, b: { c: 2, d: 3 } } as never)).toBe(
      actionKey({ b: { d: 3, c: 2 }, a: 1, type: "X", playerId: "p", timestamp: 5 } as never),
    );
  });
});
