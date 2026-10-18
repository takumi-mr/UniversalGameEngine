// ルールのテスト。テストの道具 createTestMatch は、ビルダーが同梱しているエンジンでルールを動かし、
// サーバーと同じ経路（着席の確認 → actionSchema → isValidAction → 拒否の理由）で手を指す。
// view(viewer) で「その人に何が見えるか」を確かめられる（隠し情報のあるゲームでは必ず確かめる）。
import { describe, expect, it } from "bun:test";
import { createTestMatch, createTestRng, SPECTATOR } from "@engine/extension-builder/testing";
import { ShedDeterminizer } from "./determinizer";
import { canPlayOn, handOf, secretHand, topCard, ShedRuleset, type ShedState } from "./rules";

const start = (players = ["alice", "bob"]) =>
  createTestMatch(ShedRuleset, { players, options: { handSize: 5 } });

describe("ShedRuleset", () => {
  it("着席した人に配り、1 枚を場にめくる", () => {
    const match = start(["alice", "bob", "carol"]);
    expect(match.state.flow.playOrder).toEqual(["alice", "bob", "carol"]);
    for (const id of ["alice", "bob", "carol"]) expect(handOf(match.state, id)).toHaveLength(5);
    expect(match.state.pile).toHaveLength(1);
    expect(match.state.deckCount).toBe(32 - 15 - 1);
  });

  it("手札は本人にだけ見え、相手・観戦者には枚数だけが見える", () => {
    const match = start();
    const alice = match.view("alice");
    expect(alice.hands.alice).toEqual(handOf(match.state, "alice") as never);
    expect(alice.hands.bob).toBe("?" as never);
    expect(alice.deck).toBe("?" as never);
    expect(alice.handCounts.bob).toBe(5);
    const spectator = match.view(SPECTATOR);
    expect(spectator.hands.alice).toBe("?" as never);
  });

  it("場の札と色か数字が同じ札だけを出せ、違えば理由が返る", () => {
    const match = start();
    const [me] = match.activePlayers;
    const hand = handOf(match.state, me!);
    const top = topCard(match.state);
    const bad = hand.find((card) => !canPlayOn(card, top));
    if (bad) {
      expect(match.tryAct(me!, { type: "PLAY", ...bad })).toMatchObject({
        ok: false,
        rejection: { scope: "game", code: "DOES_NOT_MATCH" },
      });
    }
    const good = hand.find((card) => canPlayOn(card, top));
    if (good) {
      match.act(me!, { type: "PLAY", ...good });
      expect(topCard(match.state)).toEqual(good);
      expect(match.state.handCounts[me!]).toBe(4);
    } else {
      // 出せる札が無ければ引く
      match.act(me!, { type: "DRAW" });
      expect(match.state.handCounts[me!]).toBe(6);
    }
  });

  it("手札を無くした人の勝ち", () => {
    const match = start();
    const [me] = match.activePlayers;
    // 局面を作るときはエンジンに読み込ませる（テストの中だけ。対局の途中を手で作る）
    const state: ShedState = {
      ...match.state,
      hands: { ...match.state.hands, [me!]: secretHand([{ color: "red", rank: 3 }], me!) },
      handCounts: { ...match.state.handCounts, [me!]: 1 },
      pile: [{ color: "red", rank: 8 }],
    };
    match.engine.loadState(state);
    match.act(me!, { type: "PLAY", color: "red", rank: 3 });
    expect(match.finished).toBe(true);
    expect(match.result.winnerIds).toEqual([me]);
  });

  it("投了すると、残りで手札の少ない人の勝ち", () => {
    const match = start().act("bob", { type: "RESIGN" });
    expect(match.result.winnerIds).toEqual(["alice"]);
  });

  it("2〜4 人で最後まで遊べて、リプレイで同じ展開になる", () => {
    for (const players of [
      ["a", "b"],
      ["a", "b", "c", "d"],
    ]) {
      const match = start(players).playRandom();
      expect(match.finished).toBe(true);
      match.verifyReplay();
    }
  });

  it("決定化は、自分の手札と枚数をそのままに、見えない札を埋め直す", () => {
    const match = start();
    const view = match.view("alice");
    const filled = ShedDeterminizer.determinize(view, "alice", createTestRng("det"));
    expect(handOf(filled, "alice")).toEqual(handOf(match.state, "alice"));
    expect(handOf(filled, "bob")).toHaveLength(5);
    expect(filled.deck.value).toHaveLength(match.state.deckCount);
  });
});
