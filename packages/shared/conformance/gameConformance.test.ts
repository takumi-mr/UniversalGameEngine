import { describe, expect, it } from "bun:test";
import { z } from "zod";
import {
  createSecret,
  defineFlowRuleset,
  defineGame,
  integerOption,
  type AnyGameDefinition,
  type BaseGameAction,
  type BaseGameState,
  type FlowState,
  type Secret,
} from "@engine/sdk";
import { gameRegistry } from "@engine/extension-host";
import { runGameConformance } from "@engine/shared/conformance/gameConformance";

interface CountState extends BaseGameState {
  count: number;
}

/** 手番の人（開始直後は席 1 の人） */
const turnOf = (state: CountState) =>
  state.activePlayers?.[0] ?? (state.players?.["1"] as string | undefined);

/** 2 人で交互に 1 を足し、5 になったら終わるゲーム。壊し方を差し替えて使う */
function counterGame(overrides: Partial<AnyGameDefinition["ruleset"]> = {}): AnyGameDefinition {
  const ruleset = {
    getInitialState: (): CountState => ({
      status: "WAITING",
      players: { "1": null, "2": null },
      activePlayers: [],
      version: 0,
      hash: "",
      count: 0,
    }),
    isValidAction: (state: CountState, action: { type: string; playerId?: string }) =>
      state.status === "PLAYING" && action.type === "ADD" && turnOf(state) === action.playerId,
    reduce: (state: CountState) => {
      const players = Object.values(state.players ?? {}) as string[];
      const next = turnOf(state) === players[0] ? players[1]! : players[0]!;
      const count = state.count + 1;
      return {
        ...state,
        count,
        activePlayers: count >= 5 ? [] : [next],
        status: count >= 5 ? ("FINISHED" as const) : state.status,
      };
    },
    checkWinCondition: (state: CountState) => ({ isFinished: state.count >= 5 }),
    getLegalActions: (state: CountState, playerId: string) =>
      state.status === "PLAYING" && turnOf(state) === playerId ? [{ type: "ADD", playerId }] : [],
    actionSchema: z.object({ type: z.literal("ADD") }),
    usesRng: false,
    ...overrides,
  };
  return {
    type: "counter",
    version: "1.0.0",
    name: "Counter",
    description: "",
    emoji: "",
    minPlayers: 2,
    maxPlayers: 2,
    ruleset,
  } as unknown as AnyGameDefinition;
}

const failed = (def: AnyGameDefinition) =>
  runGameConformance(def)
    .checks.filter((c) => !c.ok)
    .map((c) => c.name);

describe("runGameConformance", () => {
  it("正しいゲームはすべて通る", () => {
    const report = runGameConformance(counterGame());
    expect(report.ok).toBe(true);
    expect(report.checks.map((c) => c.name)).toEqual([
      "actionSchema",
      "start",
      "seats",
      "playout",
      "determinism",
      "noMathRandom",
      "legalActionsMatchSchema",
      "masking",
      "finishedResult",
      "createOptionDefaults",
    ]);
  });

  describe("席（seats）", () => {
    /** 席の数を playersConfig の長さから決めるゲーム（1〜4 人）。席の数を options で変えられる */
    const variableSeats = (seats: (options?: Record<string, unknown>) => number, extra = {}) => {
      const base = counterGame();
      return {
        ...base,
        minPlayers: 2,
        maxPlayers: 4,
        ruleset: {
          ...base.ruleset,
          getInitialState: (options?: Record<string, unknown>) => ({
            ...(base.ruleset.getInitialState(options) as CountState),
            players: Object.fromEntries(
              Array.from({ length: seats(options) }, (_, i) => [String(i + 1), null]),
            ),
          }),
        },
        ...extra,
      } as unknown as AnyGameDefinition;
    };

    it("playersConfig の長さから席を作るゲームは通る", () => {
      const def = variableSeats((o) =>
        Array.isArray(o?.playersConfig) ? o.playersConfig.length : 2,
      );
      const seats = runGameConformance(def).checks.find((c) => c.name === "seats");
      expect(seats?.ok).toBe(true);
    });

    it("席が固定で足りない（既定 2 席のまま）ゲームは、人数ごとの説明つきで落ちる", () => {
      const def = variableSeats(() => 2);
      const seats = runGameConformance(def).checks.find((c) => c.name === "seats");
      expect(seats?.ok).toBe(false);
      expect(seats?.detail).toContain("3 players: the ruleset created 2 seat(s)");
      expect(seats?.detail).toContain("options.playersConfig.length");
    });

    it("席の数を決める整数の作成時オプション（seats）があれば、playersConfig を読まなくても通る", () => {
      const def = variableSeats((o) => (typeof o?.seats === "number" ? o.seats : 2), {
        createOptions: { seats: integerOption(2, 4, { default: 2 }) },
      });
      const seats = runGameConformance(def).checks.find((c) => c.name === "seats");
      expect(seats?.ok).toBe(true);
    });

    it("席の無いゲーム（players が無い）は対象外", () => {
      const base = counterGame();
      const def = {
        ...base,
        ruleset: {
          ...base.ruleset,
          getInitialState: () => {
            const { players: _p, ...rest } = base.ruleset.getInitialState() as CountState;
            return rest;
          },
        },
      } as unknown as AnyGameDefinition;
      const seats = runGameConformance(def).checks.find((c) => c.name === "seats");
      expect(seats?.ok).toBe(true);
    });
  });

  it("actionSchema が無い", () => {
    expect(failed(counterGame({ actionSchema: undefined }))).toEqual(["actionSchema"]);
  });

  it("reduce が例外を投げる", () => {
    const report = runGameConformance(
      counterGame({
        reduce: () => {
          throw new Error("boom");
        },
      }),
    );
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.name === "playout")?.detail).toContain("boom");
  });

  it("reduce が受け取った状態を書き換える（本番の設定でも凍結して検出する）", () => {
    const base = counterGame().ruleset;
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const def = counterGame({
        reduce: (state, action, rng) => {
          (state as CountState).count += 0;
          return base.reduce(state, action, rng);
        },
      });
      expect(failed(def)).toContain("playout");
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it("Math.random を使う", () => {
    const base = counterGame().ruleset;
    const def = counterGame({
      reduce: (state, action, rng) => {
        Math.random();
        return base.reduce(state, action, rng);
      },
    });
    expect(failed(def)).toContain("noMathRandom");
    // 検査の後は元に戻っている
    expect(typeof Math.random()).toBe("number");
  });

  it("合法手がスキーマを通らない", () => {
    expect(failed(counterGame({ actionSchema: z.object({ type: z.literal("OTHER") }) }))).toEqual([
      "legalActionsMatchSchema",
    ]);
  });

  it("同じシードで結果が変わる", () => {
    let n = 0;
    const base = counterGame().ruleset;
    const def = counterGame({
      reduce: (state, action, rng) => ({ ...base.reduce(state, action, rng), noise: n++ }),
    });
    expect(failed(def)).toEqual(["determinism"]);
  });

  describe("作成時オプションの既定値", () => {
    // 目標の数（options.goal、省くと 5）まで足すゲーム
    const goalGame = (defaultGoal: number) => {
      const base = counterGame();
      const getInitialState = base.ruleset.getInitialState;
      return {
        ...base,
        createOptions: { goal: integerOption(1, 9, { default: defaultGoal }) },
        ruleset: {
          ...base.ruleset,
          getInitialState: (options?: { goal?: number }, rng?: never) => ({
            ...getInitialState(options, rng),
            goal: options?.goal ?? 5,
          }),
        },
      } as unknown as AnyGameDefinition;
    };

    it("ルールセットの既定と一致すれば通る", () => {
      expect(failed(goalGame(5))).toEqual([]);
    });

    it("ルールセットの既定とずれていれば落ちる", () => {
      expect(failed(goalGame(3))).toEqual(["createOptionDefaults"]);
    });

    it("既定値が自分の検証を通らなければ落ちる", () => {
      expect(failed(goalGame(42))).toEqual(["createOptionDefaults"]);
    });
  });

  // 組み込みのゲームはすべて通る（適合性テストが厳しすぎないこと）。
  // ゲームごとにテストを分ける: 全部を 1 つのテストで回すと、ゲームが増えるほど既定の 5 秒の枠を超えて
  // 負荷しだいで落ちるうえ、どのゲームで遅い・落ちたかも分からないため
  describe("組み込みのゲーム", () => {
    for (const def of gameRegistry.list()) {
      it(`${def.type} は通る`, () => {
        const report = runGameConformance(def, { maxSteps: 30 });
        expect(report.checks.filter((c) => !c.ok)).toEqual([]);
      });
    }
  });
});

describe("決定化の検査（determinizer）", () => {
  // 2 人がそれぞれ本人にだけ見える手札（1〜3 の札）を持ち、手番に 1 枚ずつ出す。出した札は全員に見える
  interface HandState extends FlowState {
    hands: Record<string, Secret<number[]>>;
    played: number[];
  }
  type HandAction = BaseGameAction & { type: "PLAY"; card: number };
  const ruleset = defineFlowRuleset<HandState, HandAction>({
    setup: () => ({ status: "WAITING", players: { "1": null, "2": null }, hands: {}, played: [] }),
    actionSchema: z.object({ type: z.literal("PLAY"), card: z.number().int() }),
    onStart: (s) => ({
      ...s,
      hands: Object.fromEntries(s.flow.playOrder.map((id) => [id, createSecret([1, 2, 3], [id])])),
    }),
    turn: { maxMoves: 1 },
    moves: {
      PLAY: {
        isValid: (s, a, ctx) => s.hands[ctx.playerId!]!.value.includes(a.card),
        enumerate: (s, id) => s.hands[id]!.value.map((card) => ({ type: "PLAY" as const, card })),
        apply: (s, a, ctx) => ({
          ...s,
          played: [...s.played, a.card],
          hands: {
            ...s.hands,
            [ctx.playerId]: createSecret(
              s.hands[ctx.playerId]!.value.filter((c) => c !== a.card),
              [ctx.playerId],
            ),
          },
        }),
      },
    },
    checkWinCondition: (s) => ({ isFinished: s.played.length >= 6 }),
  });
  type Determinize = (masked: HandState, viewer: string) => HandState;
  const withDeterminizer = (determinize: Determinize) =>
    defineGame({
      type: "hands",
      version: "1.0.0",
      name: "Hands",
      ruleset,
      minPlayers: 2,
      maxPlayers: 2,
      description: "",
      emoji: "?",
      determinizer: { determinize },
    }) as unknown as AnyGameDefinition;
  const report = (determinize: Determinize) =>
    runGameConformance(withDeterminizer(determinize)).checks.find((c) => c.name === "determinizer");

  // マスク済みの状態では、自分の手札は中身が、相手の手札は "?" が入っている
  const seen = (masked: HandState, id: string) => masked.hands[id] as unknown as number[] | string;

  it("見えない手札を埋めて Secret で包み直す決定化は通る", () => {
    const good: Determinize = (masked) => ({
      ...masked,
      hands: Object.fromEntries(
        masked.flow.playOrder.map((id) => {
          const v = seen(masked, id);
          return [id, createSecret(Array.isArray(v) ? v : [1, 2, 3].slice(0, 3), [id])];
        }),
      ),
    });
    expect(report(good)).toEqual({ name: "determinizer", ok: true, detail: undefined });
  });

  it("Secret で包み直さないと落ちる（マスクし直すと相手の手札が見えてしまう）", () => {
    const unwrapped: Determinize = (masked) => ({
      ...masked,
      hands: Object.fromEntries(
        masked.flow.playOrder.map((id) => {
          const v = seen(masked, id);
          return [
            id,
            Array.isArray(v) ? createSecret(v, [id]) : ([1, 2, 3] as unknown as Secret<number[]>),
          ];
        }),
      ),
    });
    const check = report(unwrapped);
    expect(check?.ok).toBe(false);
    expect(check?.detail).toContain("does not give back what they saw");
  });

  it("見えている情報（自分の手札）を変えると落ちる", () => {
    const changesOwn: Determinize = (masked, viewer) => ({
      ...masked,
      hands: Object.fromEntries(
        masked.flow.playOrder.map((id) => [
          id,
          createSecret(id === viewer ? [9] : [1, 2, 3], [id]),
        ]),
      ),
    });
    const check = report(changesOwn);
    expect(check?.ok).toBe(false);
    expect(check?.detail).toContain("legal moves differ");
  });

  it("決定化が無いゲームには項目を出さない", () => {
    expect(runGameConformance(counterGame()).checks.some((c) => c.name === "determinizer")).toBe(
      false,
    );
  });
});
