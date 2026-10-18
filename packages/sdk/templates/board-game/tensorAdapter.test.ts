// 強化学習・外部ボット用の変換のテスト: 行動 ID と合法手が 1 対 1 に対応し、どちらの席でも元の手に戻ること
import { describe, expect, it } from "bun:test";
import { createTestMatch } from "@engine/extension-builder/testing";
import { BreakthroughRuleset, CELLS } from "./rules";
import { BreakthroughTensorAdapter as adapter } from "./tensorAdapter";

describe("BreakthroughTensorAdapter", () => {
  it("観測は盤のマスの数で、自分の駒が 1・相手の駒が -1（どちらの席でも自分の駒が下）", () => {
    const match = createTestMatch(BreakthroughRuleset, { players: ["alice", "bob"] });
    for (const player of ["alice", "bob"]) {
      const obs = adapter.encodeState(match.state, player);
      expect(obs).toHaveLength(CELLS);
      expect(obs.slice(-6)).toEqual([1, 1, 1, 1, 1, 1]);
      expect(obs.slice(0, 6)).toEqual([-1, -1, -1, -1, -1, -1]);
    }
  });

  it("対局の全部の局面で、行動 ID が合法手と 1 対 1 に対応する", () => {
    const match = createTestMatch(BreakthroughRuleset, { players: ["alice", "bob"] });
    for (let step = 0; !match.finished; step++) {
      const [player] = match.activePlayers;
      const legal = match.legalActions(player!);
      const ids = adapter.encodeLegalActions(match.state, player!);
      expect(new Set(ids).size).toBe(legal.length);
      expect(ids.map((id) => adapter.decodeAction(match.state, id, player!))).toEqual(legal);
      // 決まった順に選んで進める（乱数を使わずに、いろいろな局面を通る）
      const { playerId: _p, ...action } = legal[(step * 7) % legal.length]!;
      match.act(player!, action);
    }
  });

  it("盤の外へ出る行動 ID は断る", () => {
    const match = createTestMatch(BreakthroughRuleset, { players: ["alice", "bob"] });
    // 自分の向きの左上（0）から左斜め前・前は盤の外
    expect(() => adapter.decodeAction(match.state, 0, "alice")).toThrow();
    expect(() => adapter.decodeAction(match.state, CELLS * 3, "alice")).toThrow();
  });
});
