// テストの道具（@takumi-mr/uge-extension-builder/testing）が、サーバーと同じ経路でルールセットを動かすこと。
import { describe, expect, it } from "bun:test";
import { z } from "zod";
import {
  createSecret,
  defineFlowRuleset,
  requireRng,
  type BaseGameAction,
  type FlowState,
  type Secret,
} from "@engine/sdk";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import { variableSeatsRuleset } from "@engine/shared/testing/variableSeatsGame";
import {
  createTestMatch,
  createTestRng,
  DEFAULT_TEST_NOW,
  SPECTATOR,
  TestMatchError,
} from "@engine/extension-builder/testing";

// 小さな題材: 2 人が同時に数字を伏せて出し、大きい方の勝ち（伏せた数字は Secret、配信も隠す）
interface DuelState extends FlowState {
  picks: Record<string, Secret<number>>;
  bonus: number;
}
type DuelAction = BaseGameAction & { type: "PICK"; n: number };
const Duel = defineFlowRuleset<DuelState, DuelAction>({
  setup: (_options, rng) => ({
    status: "WAITING",
    players: { "1": null, "2": null },
    picks: {},
    bonus: requireRng(rng).nextInt(1, 100),
  }),
  actionSchema: z.object({ type: z.literal("PICK"), n: z.number().int().min(1).max(3) }),
  turn: { active: "all" },
  moves: {
    PICK: {
      enumerate: () => [1, 2, 3].map((n) => ({ type: "PICK" as const, n })),
      apply: (s, a, ctx) => ({
        ...s,
        picks: { ...s.picks, [ctx.playerId]: createSecret(a.n, [ctx.playerId]) },
      }),
    },
  },
  maskAction: () => null,
  getTimeoutAction: () => ({ type: "PICK", n: 1 }),
  explainInvalidAction: (s, a) =>
    a.playerId && s.picks[a.playerId] ? { code: "ALREADY_PICKED" } : undefined,
  checkWinCondition: (s) => ({ isFinished: Object.keys(s.picks).length === 2 }),
});

describe("createTestMatch の席の数", () => {
  it("人数が既定の席数より多くても着席できる（席の数は playersConfig の長さで伝える）", () => {
    for (const players of [
      ["a", "b"],
      ["a", "b", "c"],
      ["a", "b", "c", "d"],
    ]) {
      const match = createTestMatch(variableSeatsRuleset as never, { players });
      expect(Object.keys(match.state.players ?? {})).toHaveLength(players.length);
      expect(match.state.status).toBe("PLAYING");
    }
  });

  it("席が足りないときは、ルールセットが作った席の数と直し方を示す", () => {
    // playersConfig を自分で指定して 2 席にすると、3 人目は座れない
    expect(() =>
      createTestMatch(variableSeatsRuleset as never, {
        players: ["a", "b", "c"],
        options: { playersConfig: ["human", "human"] },
      }),
    ).toThrow(/created 2 seat\(s\) for 3 player\(s\).*options\.playersConfig\.length/);
  });
});

describe("createTestMatch", () => {
  it("全員を着席させて開始し、サーバーと同じ経路で手を指す", () => {
    const match = createTestMatch(TicTacToeRuleset, { players: ["alice", "bob"] });
    expect(match.state.status).toBe("PLAYING");
    const first = match.activePlayers[0]!;
    match.act(first, { type: "PLACE", index: 4 });
    expect(match.state.board[4]).not.toBeNull();
    // 手を指した時刻は対局の時計
    expect(match.history.at(-1)?.timestamp).toBe(DEFAULT_TEST_NOW);
  });

  it("拒否の理由はサーバーと同じ（着席していない・形が違う・手番でない・ルールの理由）", () => {
    const ttt = createTestMatch(TicTacToeRuleset, { players: ["alice", "bob"] });
    const first = ttt.activePlayers[0]!;
    const second = first === "alice" ? "bob" : "alice";
    expect(ttt.tryAct("carol", { type: "PLACE", index: 0 })).toEqual({
      ok: false,
      rejection: { scope: "engine", code: "NOT_SEATED" },
    });
    expect(ttt.tryAct(first, { type: "PLACE", index: 99 })).toMatchObject({
      ok: false,
      rejection: { scope: "engine", code: "MALFORMED" },
    });
    expect(ttt.tryAct(second, { type: "PLACE", index: 0 })).toMatchObject({
      ok: false,
      rejection: { scope: "engine", code: "NOT_YOUR_TURN" },
    });
    // クライアントが playerId を偽っても、指したのは送った本人
    ttt.act(first, { type: "PLACE", index: 0, playerId: second });
    expect(ttt.history.at(-1)?.playerId).toBe(first);

    const duel = createTestMatch(Duel, { players: ["a", "b"] });
    duel.act("a", { type: "PICK", n: 2 });
    expect(duel.tryAct("a", { type: "PICK", n: 3 })).toEqual({
      ok: false,
      rejection: { scope: "game", code: "ALREADY_PICKED" },
    });
    expect(() => duel.act("a", { type: "PICK", n: 3 })).toThrow(TestMatchError);
    expect(() => duel.act("a", { type: "PICK", n: 3 })).toThrow(
      /a's PICK was rejected: game\/ALREADY_PICKED/,
    );
  });

  it("view は閲覧者ごとにマスクした状態、actionSeenBy は配信されるアクション", () => {
    const match = createTestMatch(Duel, { players: ["a", "b"] });
    match.act("a", { type: "PICK", n: 3 });
    expect(match.view("a").picks.a).toBe(3 as unknown as Secret<number>);
    expect(match.view("b").picks.a).toBe("?" as unknown as Secret<number>);
    expect(match.view(SPECTATOR).picks.a).toBe("?" as unknown as Secret<number>);
    const action = match.history.at(-1)! as DuelAction;
    expect(match.actionSeenBy(action, "b")).toBeNull();
    expect(match.actionSeenBy(action, "a")).toEqual(action);
  });

  it("同じシードなら同じ展開。createTestRng はルールセットを直接呼ぶときの乱数", () => {
    const a = createTestMatch(Duel, { players: ["a", "b"], seed: "s1" });
    const b = createTestMatch(Duel, { players: ["a", "b"], seed: "s1" });
    expect(a.state.bonus).toBe(b.state.bonus);
    expect(Duel.getInitialState(undefined, createTestRng("s1")).bonus).toBe(
      Duel.getInitialState(undefined, createTestRng("s1")).bonus,
    );
  });

  it("timeout は締切まで時計を進め、手番の全員を時間切れにする", () => {
    const match = createTestMatch(Duel, {
      players: ["a", "b"],
      turnClock: { limitMs: 60_000 },
    });
    expect(() => createTestMatch(Duel, { players: ["a", "b"] }).timeout()).toThrow(/no deadline/);
    match.advance(1_000).act("a", { type: "PICK", n: 3 });
    expect(match.timeout()).toEqual(["b"]);
    expect(match.now).toBe(DEFAULT_TEST_NOW + 60_000);
    expect(match.finished).toBe(true);
    // b は時間切れで 1 を出したことになった（b 本人にだけ見える）
    expect(match.view("b").picks.b).toBe(1 as unknown as Secret<number>);
  });

  it("playRandom は終局まで指し、リプレイで同じ展開になることを確かめられる", () => {
    const match = createTestMatch(TicTacToeRuleset, { players: ["alice", "bob"], seed: "r" });
    let steps = 0;
    match.playRandom({ seed: "moves", onStep: () => steps++ });
    expect(match.finished).toBe(true);
    expect(steps).toBeGreaterThanOrEqual(5);
    expect(() => match.verifyReplay()).not.toThrow();
  });

  it("start: false なら開始前で止まり、席がそろわない開始は失敗する", () => {
    const waiting = createTestMatch(Duel, { players: ["a"], start: false });
    expect(waiting.state.status).toBe("WAITING");
    expect(waiting.tryAct("a", { type: "PICK", n: 1 })).toMatchObject({
      rejection: { code: "NOT_PLAYING" },
    });
    expect(() => waiting.start()).toThrow(/could not be started/);
    waiting.join("b").start();
    expect(waiting.activePlayers).toEqual(["a", "b"]);
  });

  it("reduce が state を書き換えると落ちる（状態は凍結されている）", () => {
    const mutating = {
      ...TicTacToeRuleset,
      reduce: (s: Parameters<typeof TicTacToeRuleset.reduce>[0]) => {
        (s as { board: unknown[] }).board[0] = "X";
        return s;
      },
    };
    const match = createTestMatch(mutating, { players: ["alice", "bob"] });
    expect(() => match.act(match.activePlayers[0]!, { type: "PLACE", index: 0 })).toThrow();
  });
});
