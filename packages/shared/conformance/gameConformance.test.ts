import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { integerOption, type AnyGameDefinition, type BaseGameState } from "@engine/sdk";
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
      "playout",
      "determinism",
      "noMathRandom",
      "legalActionsMatchSchema",
      "masking",
      "createOptionDefaults",
    ]);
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

  it("組み込みのゲームはすべて通る（適合性テストが厳しすぎないこと）", () => {
    const failures = gameRegistry
      .list()
      .map((def) => runGameConformance(def, { maxSteps: 30 }))
      .filter((r) => !r.ok)
      .map((r) => `${r.type}: ${JSON.stringify(r.checks.filter((c) => !c.ok))}`);
    expect(failures).toEqual([]);
  });
});
