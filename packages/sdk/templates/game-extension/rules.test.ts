// ルールの単体テスト（bun:test）。ルールセットは純粋関数なので、エンジンなしで直接呼べる。
// isValidAction は PLAYING でないと通らないので、着席と開始は状態を手で作る。
import { describe, expect, test } from "bun:test";
import { NimRuleset, type NimAction, type NimState } from "./rules";

const playing = (over: Partial<NimState> = {}): NimState => ({
  ...NimRuleset.getInitialState({ stones: 5 }),
  status: "PLAYING",
  players: { "1": "alice", "2": "bob" },
  activePlayers: ["alice"],
  ...over,
});

const apply = (state: NimState, action: NimAction): NimState => {
  expect(NimRuleset.isValidAction(state, action)).toBe(true);
  const next = NimRuleset.reduce(state, action);
  const result = NimRuleset.checkWinCondition(next);
  return result.isFinished && NimRuleset.applyWinResult
    ? NimRuleset.applyWinResult(next, result)
    : next;
};

describe("NimRuleset（雛形）", () => {
  test("手番の人だけが 1〜3 個取れる", () => {
    const s = playing();
    expect(NimRuleset.getLegalActions(s, "alice").map((a) => a.type === "TAKE" && a.count)).toEqual(
      [1, 2, 3],
    );
    expect(NimRuleset.getLegalActions(s, "bob")).toEqual([]);
    expect(NimRuleset.isValidAction(s, { type: "TAKE", count: 1, playerId: "bob" })).toBe(false);
    expect(NimRuleset.isValidAction(s, { type: "TAKE", count: 4, playerId: "alice" })).toBe(false);
  });

  test("最後の石を取った人が勝つ", () => {
    let s = playing();
    s = apply(s, { type: "TAKE", count: 3, playerId: "alice" });
    expect(s.activePlayers).toEqual(["bob"]);
    s = apply(s, { type: "TAKE", count: 2, playerId: "bob" });
    expect(s.status).toBe("FINISHED");
    expect(NimRuleset.checkWinCondition(s).winnerIds).toEqual(["bob"]);
  });

  test("投了すると相手の勝ち", () => {
    const s = apply(playing(), { type: "RESIGN", playerId: "alice" });
    expect(NimRuleset.checkWinCondition(s).winnerIds).toEqual(["bob"]);
  });

  test("合法手はすべて actionSchema を通る（サーバーはスキーマで検証してから適用する）", () => {
    const schema = NimRuleset.actionSchema;
    if (!schema || typeof schema === "function") throw new Error("static actionSchema expected");
    for (const { playerId: _p, ...action } of NimRuleset.getLegalActions(playing(), "alice")) {
      expect(schema.safeParse(action).success).toBe(true);
    }
    expect(schema.safeParse({ type: "TAKE", count: 0 }).success).toBe(false);
  });
});
