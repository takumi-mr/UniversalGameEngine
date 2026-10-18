// ルールのテスト。テストの道具 createTestMatch は、ビルダーが同梱しているエンジンでルールを動かし、
// サーバーと同じ経路（着席の確認 → actionSchema → isValidAction → 拒否の理由）で手を指す。
// 同時に伏せるゲームでは、view(viewer)（状態の見え方）と actionSeenBy(action, viewer)（手の配られ方）を必ず確かめる。
import { describe, expect, it } from "bun:test";
import { createTestMatch, createTestRng, SPECTATOR } from "@engine/extension-builder/testing";
import { UniqueDeterminizer } from "./determinizer";
import { roundWinner, UniqueRuleset } from "./rules";

const start = (players = ["alice", "bob", "carol"]) =>
  createTestMatch(UniqueRuleset, { players, options: { handSize: 5 } });

describe("UniqueRuleset", () => {
  it("全員が同時に手番で、出した人から手番を外れる", () => {
    const match = start();
    expect(match.activePlayers.sort()).toEqual(["alice", "bob", "carol"]);
    match.act("alice", { type: "PICK", card: 5 });
    expect(match.activePlayers.sort()).toEqual(["bob", "carol"]);
    // 同じラウンドに 2 枚は出せない
    expect(match.tryAct("alice", { type: "PICK", card: 4 })).toMatchObject({ ok: false });
  });

  it("伏せた札は本人にだけ見え、手そのものも他の人・観戦者には配られない", () => {
    const match = start().act("alice", { type: "PICK", card: 5 });
    expect(match.view("alice").picks.alice).toBe(5 as never);
    expect(match.view("bob").picks.alice).toBe("?" as never);
    expect(match.view(SPECTATOR).picks.alice).toBe("?" as never);
    // 手札はまだ減らない（減ると、何を出したかが公開の手札から分かってしまう）
    expect(match.view("bob").remaining.alice).toHaveLength(5);
    const action = match.history.at(-1)!;
    expect(match.actionSeenBy(action, "alice")).not.toBeNull();
    expect(match.actionSeenBy(action, "bob")).toBeNull();
    expect(match.actionSeenBy(action, SPECTATOR)).toBeNull();
  });

  it("そろったら開き、重ならなかった一番大きい数の人が 1 点", () => {
    const match = start();
    match.act("alice", { type: "PICK", card: 5 });
    match.act("bob", { type: "PICK", card: 5 });
    match.act("carol", { type: "PICK", card: 3 });
    expect(match.state.lastRound).toEqual({
      picks: { alice: 5, bob: 5, carol: 3 },
      winner: "carol",
    });
    expect(match.state.scores).toEqual({ alice: 0, bob: 0, carol: 1 });
    expect(match.state.remaining.alice).toEqual([1, 2, 3, 4]);
    expect(match.state.round).toBe(2);
  });

  it("重ならない数が無ければ誰も取れない", () => {
    expect(roundWinner({ a: 2, b: 2 })).toBeNull();
    expect(roundWinner({ a: 4, b: 2, c: 4 })).toBe("b");
  });

  it("札が尽きたら点の多い人の勝ち。2〜4 人で最後まで遊べて、リプレイで同じ展開になる", () => {
    for (const players of [
      ["a", "b"],
      ["a", "b", "c", "d"],
    ]) {
      const match = start(players).playRandom();
      expect(match.finished).toBe(true);
      expect(match.state.round).toBe(6);
      match.verifyReplay();
    }
  });

  it("決定化は、相手の伏せた札をその人の手札の札で埋める", () => {
    const match = start()
      .act("bob", { type: "PICK", card: 4 })
      .act("alice", { type: "PICK", card: 2 });
    const filled = UniqueDeterminizer.determinize(
      match.view("alice"),
      "alice",
      createTestRng("det"),
    );
    expect(filled.picks.alice!.value).toBe(2);
    expect(match.state.remaining.bob).toContain(filled.picks.bob!.value);
    expect(filled.picks.carol).toBeUndefined();
  });
});
