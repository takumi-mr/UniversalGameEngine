// テンソルアダプタのテスト（bun:test）。行動 ID と合法手が 1 対 1 に対応することを確かめる。
import { describe, expect, test } from "bun:test";
import { NimRuleset, type NimState } from "./rules";
import { NimTensorAdapter } from "./tensorAdapter";

const playing = (stones: number): NimState => ({
  ...NimRuleset.getInitialState({ stones }),
  status: "PLAYING",
  players: { "1": "alice", "2": "bob" },
  activePlayers: ["alice"],
});

describe("NimTensorAdapter（雛形）", () => {
  test("観測は自分視点", () => {
    expect(NimTensorAdapter.encodeState(playing(5), "alice")).toEqual([5, 1]);
    expect(NimTensorAdapter.encodeState(playing(5), "bob")).toEqual([5, 0]);
  });

  test("行動 ID を戻すと合法手と一致する", () => {
    for (const stones of [1, 2, 5]) {
      const s = playing(stones);
      const ids = NimTensorAdapter.encodeLegalActions(s, "alice");
      const takes = NimRuleset.getLegalActions(s, "alice").filter((a) => a.type === "TAKE");
      expect(ids.map((id) => NimTensorAdapter.decodeAction(s, id, "alice"))).toEqual(takes);
      expect(new Set(ids).size).toBe(ids.length);
    }
    expect(NimTensorAdapter.encodeLegalActions(playing(5), "bob")).toEqual([]);
  });
});
