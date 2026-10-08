import { describe, expect, test } from "bun:test";
import {
  FlowConfigError,
  TurnOrder,
  defineFlowRuleset,
  type BaseGameAction,
  type FlowState,
  type GameRuleset,
} from "@engine/sdk";

// 小さな題材: 「入札（同時）→ 取り合い（1 人 1 回ずつ）→ 足し算（席順、合計 10 以上で手番の人の勝ち）」
interface TestState extends FlowState {
  bids: Record<string, number>;
  picks: string[];
  total: number;
  lastMover: string | null;
  resigned: string | null;
  sleeping: string[];
  log: string[];
}

type TestAction =
  | { type: "BID"; amount: number; playerId?: string }
  | { type: "PICK"; playerId?: string }
  | { type: "ADD"; n: number; playerId?: string }
  | { type: "END_TURN"; playerId?: string }
  | { type: "SKIP_TO_ADD"; playerId?: string }
  | { type: "RESIGN"; playerId?: string };

const winner = (state: TestState) =>
  state.resigned
    ? { isFinished: true, winnerIds: state.flow.playOrder.filter((p) => p !== state.resigned) }
    : state.total >= 10
      ? { isFinished: true, winnerIds: state.lastMover ? [state.lastMover] : [] }
      : { isFinished: false };

const makeRuleset = (overrides: { addMaxMoves?: number } = {}) =>
  defineFlowRuleset<TestState, TestAction>({
    setup: () => ({
      status: "WAITING",
      players: { a: null, b: null, c: null },
      bids: {},
      picks: [],
      total: 0,
      lastMover: null,
      resigned: null,
      sleeping: [],
      log: [],
    }),
    onStart: (state) => ({ ...state, log: [...state.log, "start"] }),
    moves: {
      RESIGN: { anytime: true, apply: (state, _a, ctx) => ({ ...state, resigned: ctx.playerId }) },
    },
    phases: {
      bid: {
        turn: { active: "all" },
        moves: {
          BID: {
            isValid: (_s, a) => a.amount >= 0,
            enumerate: () => [{ type: "BID", amount: 1 }],
            apply: (state, a, ctx) => ({
              ...state,
              bids: { ...state.bids, [ctx.playerId]: a.amount },
            }),
          },
        },
        // 全員が入札したらフェーズを終える（同時手番の 1 手番 = 全員が 1 回ずつ）
        endIf: (state) => Object.keys(state.bids).length === state.flow.playOrder.length,
        next: "pick",
        onEnd: (state) => ({ ...state, log: [...state.log, "bid:end"] }),
      },
      pick: {
        turn: { order: TurnOrder.ONCE, maxMoves: 1 },
        moves: {
          PICK: {
            enumerate: () => [{ type: "PICK" }],
            apply: (state, _a, ctx) => ({ ...state, picks: [...state.picks, ctx.playerId] }),
          },
        },
        next: "add",
      },
      add: {
        turn: {
          order: TurnOrder.RESET,
          maxMoves: overrides.addMaxMoves,
          skip: (state, playerId) => state.sleeping.includes(playerId),
          onBegin: (state, ctx) => ({
            ...state,
            log: [...state.log, `turn:${ctx.flow.currentPlayer}`],
          }),
        },
        moves: {
          ADD: {
            isValid: (_s, a) => a.n >= 1 && a.n <= 3,
            enumerate: () => [1, 2, 3, 4].map((n) => ({ type: "ADD" as const, n })),
            apply: (state, a, ctx) => ({
              ...state,
              total: state.total + a.n,
              lastMover: ctx.playerId,
            }),
          },
          END_TURN: {
            apply: (state, _a, ctx) => {
              ctx.events.endTurn();
              return state;
            },
          },
        },
      },
    },
    checkWinCondition: winner,
  });

/** エンジンの代わりに、合法なときだけ reduce する */
const step = (
  rules: GameRuleset<TestState, TestAction>,
  state: TestState,
  action: TestAction | { type: "START"; playerId?: string },
): TestState => {
  const a = action as TestAction;
  expect(rules.isValidAction(state, a)).toBe(true);
  return rules.reduce(state, a);
};

const seated = (rules: GameRuleset<TestState, TestAction>): TestState => ({
  ...rules.getInitialState(),
  players: { a: "A", b: "B", c: "C" },
});

describe("defineFlowRuleset", () => {
  test("初期状態に flow が付き、全席がそろうまで START を受け付けない", () => {
    const rules = makeRuleset();
    const initial = rules.getInitialState();
    expect(initial.flow.phase).toBe("bid");
    expect(initial.flow.turn).toBe(0);
    const partial = { ...initial, players: { a: "A", b: null, c: null } };
    expect(rules.isValidAction(partial, { type: "START" } as unknown as TestAction)).toBe(false);
    expect(rules.isValidAction(seated(rules), { type: "START" } as unknown as TestAction)).toBe(
      true,
    );
  });

  test("START で onStart → 最初のフェーズが始まり、同時手番なら全員が手番になる", () => {
    const rules = makeRuleset();
    const state = step(rules, seated(rules), { type: "START", playerId: "A" });
    expect(state.status).toBe("PLAYING");
    expect(state.log).toEqual(["start"]);
    expect(state.flow).toMatchObject({ phase: "bid", turn: 1, playOrder: ["A", "B", "C"] });
    expect(state.activePlayers).toEqual(["A", "B", "C"]);
  });

  test("同時手番: 指し終えた人から手番を外し、全員そろうと次のフェーズへ", () => {
    const rules = makeRuleset();
    let state = step(rules, seated(rules), { type: "START" });
    state = step(rules, state, { type: "BID", amount: 3, playerId: "B" });
    expect(state.activePlayers).toEqual(["A", "C"]);
    expect(rules.isValidAction(state, { type: "BID", amount: 1, playerId: "B" })).toBe(false);
    state = step(rules, state, { type: "BID", amount: 1, playerId: "A" });
    state = step(rules, state, { type: "BID", amount: 2, playerId: "C" });
    expect(state.log).toEqual(["start", "bid:end"]);
    expect(state.flow.phase).toBe("pick");
    expect(state.activePlayers).toEqual(["A"]);
  });

  test("TurnOrder.ONCE: 全員が 1 回ずつ指すと次のフェーズへ。フェーズにない手は指せない", () => {
    const rules = makeRuleset();
    let state = step(rules, seated(rules), { type: "START" });
    for (const p of ["A", "B", "C"])
      state = step(rules, state, { type: "BID", amount: 0, playerId: p });
    expect(rules.isValidAction(state, { type: "ADD", n: 1, playerId: "A" })).toBe(false);
    state = step(rules, state, { type: "PICK", playerId: "A" });
    expect(state.activePlayers).toEqual(["B"]);
    expect(rules.isValidAction(state, { type: "PICK", playerId: "A" })).toBe(false);
    state = step(rules, state, { type: "PICK", playerId: "B" });
    state = step(rules, state, { type: "PICK", playerId: "C" });
    expect(state.picks).toEqual(["A", "B", "C"]);
    expect(state.flow.phase).toBe("add");
    // RESET なので先頭（A）から
    expect(state.activePlayers).toEqual(["A"]);
  });

  const toAddPhase = (rules: GameRuleset<TestState, TestAction>, sleeping: string[] = []) => {
    let state = step(rules, { ...seated(rules), sleeping }, { type: "START" });
    for (const p of ["A", "B", "C"])
      state = step(rules, state, { type: "BID", amount: 0, playerId: p });
    for (const p of ["A", "B", "C"]) state = step(rules, state, { type: "PICK", playerId: p });
    return state;
  };

  test("maxMoves が無ければ events.endTurn() で手番を終える。onBegin が手番ごとに呼ばれる", () => {
    const rules = makeRuleset();
    let state = toAddPhase(rules);
    state = step(rules, state, { type: "ADD", n: 2, playerId: "A" });
    state = step(rules, state, { type: "ADD", n: 1, playerId: "A" });
    expect(state.activePlayers).toEqual(["A"]);
    expect(state.flow.numMoves).toEqual({ A: 2 });
    state = step(rules, state, { type: "END_TURN", playerId: "A" });
    expect(state.activePlayers).toEqual(["B"]);
    expect(state.flow.numMoves).toEqual({});
    expect(state.log.filter((l) => l.startsWith("turn:"))).toEqual(["turn:A", "turn:B"]);
  });

  test("maxMoves に達すると自動で手番を終え、skip の人は飛ばす", () => {
    const rules = makeRuleset({ addMaxMoves: 1 });
    let state = toAddPhase(rules, ["B"]);
    state = step(rules, state, { type: "ADD", n: 1, playerId: "A" });
    expect(state.activePlayers).toEqual(["C"]);
    state = step(rules, state, { type: "ADD", n: 1, playerId: "C" });
    expect(state.activePlayers).toEqual(["A"]);
  });

  test("決着した手の後は手番を進めない。anytime の手は手番でなくても指せる", () => {
    const rules = makeRuleset({ addMaxMoves: 1 });
    let state = toAddPhase(rules);
    state = step(rules, state, { type: "RESIGN", playerId: "C" });
    expect(state.activePlayers).toEqual([]);
    expect(rules.checkWinCondition(state).winnerIds).toEqual(["A", "B"]);
  });

  test("getLegalActions: 手番の人だけに、isValid を通る候補を返す（enumerate の無い手は含めない）", () => {
    const rules = makeRuleset({ addMaxMoves: 1 });
    const state = toAddPhase(rules);
    expect(rules.getLegalActions(state, "A")).toEqual([
      { type: "ADD", n: 1, playerId: "A" },
      { type: "ADD", n: 2, playerId: "A" },
      { type: "ADD", n: 3, playerId: "A" },
    ]);
    expect(rules.getLegalActions(state, "B")).toEqual([]);
  });

  test("reduce は渡された状態を書き換えない", () => {
    const rules = makeRuleset();
    const initial = seated(rules);
    const frozen = JSON.parse(JSON.stringify(initial)) as TestState;
    const deepFreeze = (o: unknown) => {
      if (o && typeof o === "object") {
        Object.freeze(o);
        Object.values(o).forEach(deepFreeze);
      }
    };
    deepFreeze(frozen);
    const started = rules.reduce(frozen, { type: "START" } as unknown as TestAction);
    expect(started.status).toBe("PLAYING");
    expect(frozen.status).toBe("WAITING");
  });

  test("phases を書かなければ main の 1 フェーズ。setPhase で存在しないフェーズは失敗する", () => {
    type S = FlowState & { n: number };
    type A = { type: "INC"; playerId?: string } | { type: "JUMP"; playerId?: string };
    const rules = defineFlowRuleset<S, A>({
      setup: () => ({ status: "WAITING", players: { "1": null, "2": null }, n: 0 }),
      turn: { maxMoves: 1 },
      moves: {
        INC: { apply: (s) => ({ ...s, n: s.n + 1 }) },
        JUMP: {
          apply: (s, _a, ctx) => {
            ctx.events.setPhase("nowhere");
            return s;
          },
        },
      },
      checkWinCondition: (s) => ({ isFinished: s.n >= 3 }),
    });
    let state: S = { ...rules.getInitialState(), players: { "1": "p", "2": "q" } };
    state = rules.reduce(state, { type: "START" } as unknown as A);
    expect(state.flow.phase).toBe("main");
    state = rules.reduce(state, { type: "INC", playerId: "p" });
    expect(state.activePlayers).toEqual(["q"]);
    expect(() => rules.reduce(state, { type: "JUMP", playerId: "q" })).toThrow(
      'setPhase() in the JUMP move of phase "main": unknown phase "nowhere"',
    );
  });

  test("フェーズが終わり続ける設定は上限で止める", () => {
    type S = FlowState;
    const rules = defineFlowRuleset<S, BaseGameAction>({
      setup: () => ({ status: "WAITING", players: { "1": null } }),
      phases: { loop: { endIf: () => true } },
      checkWinCondition: () => ({ isFinished: false }),
    });
    const state: S = { ...rules.getInitialState(), players: { "1": "p" } };
    expect(() => rules.reduce(state, { type: "START" })).toThrow(/Too many/);
  });
});

describe("設定の検査（defineFlowRuleset を呼んだ時点）", () => {
  type S = FlowState;
  type A = BaseGameAction;
  const base = {
    setup: () => ({ status: "WAITING" as const, players: { "1": null } }),
    checkWinCondition: () => ({ isFinished: false }),
  };
  const problemsOf = (config: unknown): string[] => {
    try {
      defineFlowRuleset<S, A>(config as Parameters<typeof defineFlowRuleset<S, A>>[0]);
      return [];
    } catch (err) {
      expect(err).toBeInstanceOf(FlowConfigError);
      return (err as FlowConfigError).problems;
    }
  };

  test("存在しないフェーズ名・関数でない apply・不正な手番の設定をまとめて知らせる", () => {
    const problems = problemsOf({
      ...base,
      startPhase: "setup",
      phases: {
        draft: {
          next: "plya",
          turn: { active: "everyone", maxMoves: 0, order: { first: () => 0 } },
          moves: { PICK: { apply: "nope" }, PASS: { apply: () => ({}), enumerate: 1 } },
        },
        play: { moves: { MOVE: { apply: (s: S) => s } } },
      },
    });
    expect(problems).toEqual([
      'startPhase: unknown phase "setup" (phases: "draft", "play")',
      "phases.draft.moves.PICK.apply must be a function",
      "phases.draft.moves.PASS.enumerate must be a function",
      'phases.draft.turn.active must be "current", "all" or "others" (got "everyone")',
      "phases.draft.turn.maxMoves must be a positive integer (got 0)",
      "phases.draft.turn.order must have first() and next() (see TurnOrder)",
      'phases.draft.next: unknown phase "plya" (phases: "draft", "play")',
    ]);
  });

  test("手番の人が指せる手も終わる条件も無いフェーズは、対局が止まるので知らせる", () => {
    const problems = problemsOf({
      ...base,
      moves: { RESIGN: { anytime: true, apply: (s: S) => s } },
      phases: { waiting: {}, play: { moves: { MOVE: { apply: (s: S) => s } } } },
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("phases.waiting has no moves for the player on turn");
    // 終わる条件があれば手が無くてもよい（onBegin で準備して次へ進むフェーズなど）
    expect(
      problemsOf({
        ...base,
        phases: {
          deal: { endIf: () => true, next: "play" },
          play: { moves: { MOVE: { apply: (s: S) => s } } },
        },
      }),
    ).toEqual([]);
  });

  test("関数で書いた next が存在しないフェーズを返したら、どこの誤りかを添えて失敗する", () => {
    const rules = defineFlowRuleset<S, A>({
      ...base,
      turn: { maxMoves: 1 },
      phases: {
        main: {
          moves: { GO: { apply: (s: S, _a, ctx) => (ctx.events.endPhase(), s) } },
          next: () => "missing",
        },
      },
    });
    const state = rules.reduce(
      { ...rules.getInitialState(), players: { "1": "p" } },
      { type: "START" },
    );
    expect(() => rules.reduce(state, { type: "GO", playerId: "p" })).toThrow(
      'phases.main.next returned: unknown phase "missing"',
    );
  });
});
