import { expect, test, describe } from "bun:test";
import {
  createSecret,
  isSecret,
  type BaseGameAction,
  type BaseGameState,
  type GameRuleset,
} from "@engine/sdk";

describe("GameRules Utilities", () => {
  test("createSecret should create a secret object", () => {
    const secret = createSecret("value", ["p1"], "masked");
    expect(secret.__isSecret).toBe(true);
    expect(secret.value).toBe("value");
    expect(secret.visibleTo).toEqual(["p1"]);
    expect(secret.maskedValue).toBe("masked");
  });

  test("isSecret should identify secret objects", () => {
    expect(isSecret(createSecret("v", ["*"]))).toBe(true);
    expect(isSecret({ __isSecret: true })).toBe(true);
    expect(isSecret({ value: "v" })).toBe(false);
    expect(isSecret(null)).toBe(false);
    expect(isSecret("secret")).toBe(false);
  });
});

describe("ActionRejection の params", () => {
  // 分岐ごとに params の項目が違っても、戻り値の型を書かずに書ける（型チェックで確かめる）
  const explain: NonNullable<GameRuleset<BaseGameState, BaseGameAction>["explainInvalidAction"]> = (
    state,
  ) =>
    state.status === "PLAYING"
      ? { code: "A", params: { min: 1 } }
      : { code: "B", params: { max: 2 } };

  test("項目の違う params を返せる", () => {
    expect(explain({ status: "PLAYING" }, { type: "X" })).toEqual({
      code: "A",
      params: { min: 1 },
    });
  });
});
