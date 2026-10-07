// packages/shared/__tests__/turnClock.test.ts
// 部屋の持ち時間（turnClock）: エンジンが手番の交代ごとに締切を引き直し、締切を過ぎると TIMEOUT を受け付ける。
// 締切はアクションの timestamp から決まるので、リプレイでも同じ状態（ハッシュ）になる。
import { describe, it, expect } from "bun:test";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { ReplayEngine } from "@engine/shared/ReplayEngine";
import {
  TicTacToeRuleset,
  type TicTacToeState,
  type TicTacToeAction,
} from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import {
  DAY_MS,
  defineFlowRuleset,
  effectiveDeadline,
  type BaseGameAction,
  type FlowState,
} from "@engine/sdk";

const T0 = 1_700_000_000_000;

function ticTacToe(limitMs = DAY_MS) {
  const engine = new UniversalEngine<TicTacToeState, TicTacToeAction>(TicTacToeRuleset, {
    clientSeed: "c",
    serverSeed: "s",
    turnClock: { limitMs, async: true },
  });
  engine.dispatch({ type: "JOIN", playerId: "a" });
  engine.dispatch({ type: "JOIN", playerId: "b" });
  engine.dispatch({ type: "START", playerId: "a", timestamp: T0 });
  return engine;
}

const place = (playerId: string, index: number, timestamp: number): TicTacToeAction =>
  ({ type: "PLACE", index, playerId, timestamp }) as TicTacToeAction;

describe("turnClock（部屋の持ち時間）", () => {
  it("開始前は締切が無く、開始と手番の交代で timestamp + limitMs に引き直す", () => {
    const waiting = new UniversalEngine<TicTacToeState, TicTacToeAction>(TicTacToeRuleset, {
      turnClock: { limitMs: DAY_MS, async: true },
    });
    expect(waiting.getState().turnClock).toEqual({ limitMs: DAY_MS, async: true });

    const engine = ticTacToe();
    const first = engine.getState();
    expect(first.turnClock).toEqual({
      limitMs: DAY_MS,
      async: true,
      deadline: T0 + DAY_MS,
      startedAt: T0,
      sequence: 1,
    });
    const mover = first.activePlayers![0]!;
    expect(engine.dispatch(place(mover, 4, T0 + 5_000))).toBe(true);
    expect(engine.getState().turnClock?.deadline).toBe(T0 + 5_000 + DAY_MS);
    // 同じミリ秒に手番が変わっても区別できるよう、引き直した回数を数える
    expect(engine.getState().turnClock?.sequence).toBe(2);
    expect(effectiveDeadline(engine.getState())).toBe(T0 + 5_000 + DAY_MS);
  });

  it("持ち時間を指定しなければ turnClock は無い。limitMs が不正なら作れない", () => {
    const engine = new UniversalEngine<TicTacToeState, TicTacToeAction>(TicTacToeRuleset, {});
    expect(engine.getState().turnClock).toBeUndefined();
    expect(
      () =>
        new UniversalEngine<TicTacToeState, TicTacToeAction>(TicTacToeRuleset, {
          turnClock: { limitMs: 0 },
        }),
    ).toThrow(/limitMs/);
  });

  it("締切前の TIMEOUT は無効。締切を過ぎると手番の側が負け、終局後は締切が消える", () => {
    const engine = ticTacToe();
    const mover = engine.getState().activePlayers![0]!;
    const deadline = T0 + DAY_MS;
    expect(engine.dispatch({ type: "TIMEOUT", playerId: mover, timestamp: deadline - 1 })).toBe(
      false,
    );
    expect(engine.dispatch({ type: "TIMEOUT", playerId: mover, timestamp: deadline })).toBe(true);
    const s = engine.getState();
    expect(s.status).toBe("FINISHED");
    expect(s.turnClock).toEqual({ limitMs: DAY_MS, async: true, sequence: 1 });
  });

  it("リプレイで同じ締切・同じハッシュになる", () => {
    const engine = ticTacToe();
    const mover = engine.getState().activePlayers![0]!;
    engine.dispatch(place(mover, 0, T0 + 1_000));
    const other = engine.getState().activePlayers![0]!;
    engine.dispatch(place(other, 4, T0 + 2_000));
    engine.dispatch({ type: "TIMEOUT", playerId: mover, timestamp: T0 + 2_000 + DAY_MS });
    const record = engine.getGameRecord("g");
    const replay = new ReplayEngine(TicTacToeRuleset, record);
    expect(replay.verify(record)).toBe(true);
  });

  describe("同時手番（ヘルパーで書いたゲーム）", () => {
    interface S extends FlowState {
      picks: Record<string, number>;
    }
    type A = { type: "PICK"; n: number } & BaseGameAction;
    const rules = defineFlowRuleset<S, A>({
      setup: () => ({ status: "WAITING", players: { "1": null, "2": null, "3": null }, picks: {} }),
      turn: { active: "all" },
      moves: {
        PICK: {
          enumerate: () => [{ type: "PICK", n: 1 }],
          apply: (s, a, ctx) => ({ ...s, picks: { ...s.picks, [ctx.playerId]: a.n } }),
        },
      },
      // 時間切れの人は 0 を選んだことにする
      getTimeoutAction: () => ({ type: "PICK", n: 0 }),
      checkWinCondition: (s) => ({ isFinished: Object.keys(s.picks).length === 3 }),
    });

    const start = () => {
      const engine = new UniversalEngine<S, A>(rules, { turnClock: { limitMs: 1_000 } });
      for (const p of ["a", "b", "c"]) engine.dispatch({ type: "JOIN", playerId: p });
      engine.dispatch({ type: "START", playerId: "a", timestamp: T0 });
      return engine;
    };

    it("誰かが指し終えても締切は延びず、残りの人は同じ締切で続けて時間切れになる", () => {
      const engine = start();
      engine.dispatch({ type: "PICK", n: 5, playerId: "a", timestamp: T0 + 100 } as A);
      expect(engine.getState().activePlayers).toEqual(["b", "c"]);
      expect(engine.getState().turnClock?.deadline).toBe(T0 + 1_000);

      expect(engine.dispatch({ type: "TIMEOUT", playerId: "b", timestamp: T0 + 1_000 })).toBe(true);
      // b は 0 を選んだことになって手番から外れた。c の締切は過ぎたまま
      expect(engine.getState().picks).toEqual({ a: 5, b: 0 });
      expect(engine.getState().turnClock?.deadline).toBe(T0 + 1_000);
      expect(engine.dispatch({ type: "TIMEOUT", playerId: "c", timestamp: T0 + 1_000 })).toBe(true);
      expect(engine.getState().status).toBe("FINISHED");
    });
  });
});
