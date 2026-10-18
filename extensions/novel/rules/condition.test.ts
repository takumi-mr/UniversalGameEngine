// シナリオの条件の式: new Function で動かしていたときと同じ結果になる（シナリオで使っている式と、その書き方の組み合わせ）
import { describe, expect, it } from "bun:test";
import { evaluateExpression } from "@engine/ext-novel/rules/condition";
import { cradleScenario } from "@engine/ext-novel/rules/scenarioData";

/** 以前の評価のしかた（テストでだけ使う。答え合わせ用） */
const viaFunction = (source: string, scope: Record<string, unknown>) =>
  new Function(...Object.keys(scope), `return ${source}`)(...Object.values(scope)) as unknown;

describe("evaluateExpression", () => {
  const scopes = [
    { sanity: 50, syncRate: 75, minato_trust: 1, strength: 11 },
    { sanity: 30, syncRate: 60, minato_trust: 0, strength: 10 },
    { sanity: 40, syncRate: 70, minato_trust: 2, strength: 3 },
  ];

  it("シナリオの条件は以前と同じ結果になる", () => {
    const conditions = Object.values(cradleScenario)
      .map((node) => (node as { if?: string }).if)
      .filter((c): c is string => typeof c === "string");
    expect(conditions.length).toBeGreaterThan(0);
    for (const condition of [...conditions, "strength > 10"]) {
      for (const scope of scopes) {
        expect(evaluateExpression(condition, scope) as unknown).toBe(viaFunction(condition, scope));
      }
    }
  });

  it("比較・論理・否定・括弧・文字列・真偽値", () => {
    const scope = { a: 3, b: 5, path: "left", done: true };
    for (const source of [
      "a < b",
      "a >= 3 && b <= 5",
      "a > 4 || b === 5",
      "!(a > 4) && done",
      "path === 'left'",
      'path !== "right"',
      "a == 3 && b != 4",
      "(a > 1 || b > 9) && !done",
      "done === true",
      "a === null",
    ]) {
      expect(evaluateExpression(source, scope) as unknown).toBe(viaFunction(source, scope));
    }
  });

  it("知らない名前・読めない式は例外（呼ぶ側が false にする）", () => {
    expect(() => evaluateExpression("missing > 1", {})).toThrow("missing is not defined");
    expect(() => evaluateExpression("a >", { a: 1 })).toThrow();
    expect(() => evaluateExpression("a + 1", { a: 1 })).toThrow();
    expect(() => evaluateExpression("alert(1)", { alert: 1 })).toThrow();
  });
});
