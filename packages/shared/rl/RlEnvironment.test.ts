import { describe, expect, it } from "bun:test";
import { ReversiRuleset } from "@engine/ext-reversi/rules/ReversiRuleset";
import { ReversiTensorAdapter } from "@engine/ext-reversi/ai/ReversiTensorAdapter";
import {
  observe,
  RlEnvironment,
  tensorSpecOf,
  type AnyTensorAdapter,
} from "@engine/shared/rl/RlEnvironment";
import {
  variableSeatsAdapter,
  variableSeatsRuleset,
} from "@engine/shared/testing/variableSeatsGame";

const adapterWith = (spec: AnyTensorAdapter["spec"]): AnyTensorAdapter => ({
  ...(ReversiTensorAdapter as unknown as AnyTensorAdapter),
  spec,
});

function playing() {
  const state = ReversiRuleset.getInitialState();
  state.status = "PLAYING";
  state.players = { 1: "black", [-1]: "white" };
  state.activePlayers = ["black"];
  return state;
}

describe("tensorSpecOf", () => {
  it("宣言が無ければ null", () => {
    expect(tensorSpecOf(ReversiTensorAdapter as unknown as AnyTensorAdapter)).toBeNull();
  });

  it("宣言をそのまま返す", () => {
    const spec = { actionCount: 64, observationShape: [1, 8, 8] };
    expect(tensorSpecOf(adapterWith(spec))).toEqual(spec);
  });

  it("行動の数・形が正の整数でなければ例外", () => {
    expect(() => tensorSpecOf(adapterWith({ actionCount: 0, observationShape: [64] }))).toThrow();
    expect(() => tensorSpecOf(adapterWith({ actionCount: 64, observationShape: [] }))).toThrow();
    expect(() =>
      tensorSpecOf(adapterWith({ actionCount: 64, observationShape: [8, 0] })),
    ).toThrow();
    expect(() => tensorSpecOf(adapterWith({ actionCount: 6.5, observationShape: [8] }))).toThrow();
  });
});

describe("observe と宣言の照合", () => {
  const game = (spec: AnyTensorAdapter["spec"]) => ({
    ruleset: ReversiRuleset as never,
    adapter: adapterWith(spec),
  });

  it("宣言どおりなら通る（宣言なしも通る）", () => {
    const state = playing();
    expect(
      observe(game({ actionCount: 64, observationShape: [1, 8, 8] }), state).stateTensor,
    ).toHaveLength(64);
    expect(observe(game(undefined), state).stateTensor).toHaveLength(64);
  });

  it("観測の長さが宣言と違えば例外", () => {
    expect(() =>
      observe(game({ actionCount: 64, observationShape: [2, 8, 8] }), playing()),
    ).toThrow(/needs 128/);
  });

  it("合法手の ID が行動の数の外なら例外", () => {
    // 初期局面の合法手は 19, 26, 37, 44
    expect(() => observe(game({ actionCount: 40, observationShape: [64] }), playing())).toThrow(
      /outside spec.actionCount 40/,
    );
  });
});

describe("Reset の席の数", () => {
  const game = { ruleset: variableSeatsRuleset as never, adapter: variableSeatsAdapter };

  it("playerIds の人数で席を作る（既定は 2 席のゲームでも 3・4 人で始まる）", () => {
    for (const n of [2, 3, 4]) {
      const env = new RlEnvironment(game);
      const t = env.reset(Array.from({ length: n }, (_, i) => `p${i + 1}`));
      expect(Object.keys(env.engine.getState().players ?? {})).toHaveLength(n);
      expect(t.activePlayers).toEqual(["p1"]);
    }
  });

  it("playerIds を省くと、ゲームの既定の席数（2）で始まる", () => {
    const env = new RlEnvironment(game);
    env.reset();
    expect(Object.keys(env.engine.getState().players ?? {})).toHaveLength(2);
  });
});
