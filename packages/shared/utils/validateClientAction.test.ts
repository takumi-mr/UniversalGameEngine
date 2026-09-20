// packages/shared/utils/validateClientAction.test.ts
import { describe, it, expect } from "bun:test";
import { z } from "zod";
import {
  sanitizeClientAction,
  validateClientAction,
  CLIENT_ACTION_MAX_BYTES,
  CLIENT_ACTION_MAX_DEPTH,
} from "@engine/shared/utils/validateClientAction";
import { TicTacToeRuleset } from "@engine/shared/rules/TicTacToeRuleset";
import type { BaseGameAction } from "@engine/shared/GameRules";

const state = TicTacToeRuleset.getInitialState();

const reason = (input: unknown) => {
  const r = sanitizeClientAction(input);
  return r.ok ? "OK" : r.reason;
};

describe("sanitizeClientAction", () => {
  it("type を持つプレーンなオブジェクトだけを通す", () => {
    expect(reason({ type: "PLACE", index: 0 })).toBe("OK");
    expect(reason(null)).toBe("NOT_OBJECT");
    expect(reason("PLACE")).toBe("NOT_OBJECT");
    expect(reason(["PLACE"])).toBe("NOT_OBJECT");
    expect(reason(new Date())).toBe("NOT_OBJECT");
    expect(reason(new (class Foo {})())).toBe("NOT_OBJECT");
    expect(reason(Object.create(null))).toBe("INVALID_TYPE");
    expect(reason({})).toBe("INVALID_TYPE");
    expect(reason({ type: 1 })).toBe("INVALID_TYPE");
    expect(reason({ type: "" })).toBe("INVALID_TYPE");
    expect(reason({ type: "x".repeat(65) })).toBe("INVALID_TYPE");
  });

  it("JSON で表せない値・プロトタイプ汚染キー・深すぎるネストを弾く", () => {
    expect(reason({ type: "A", n: NaN })).toBe("INVALID_VALUE");
    expect(reason({ type: "A", n: Infinity })).toBe("INVALID_VALUE");
    expect(reason({ type: "A", f: () => 1 })).toBe("INVALID_VALUE");
    expect(reason({ type: "A", b: 1n })).toBe("INVALID_VALUE");
    expect(reason({ type: "A", u: undefined })).toBe("INVALID_VALUE");
    expect(reason({ type: "A", d: new Date() })).toBe("INVALID_VALUE");
    expect(reason({ type: "A", buf: Buffer.from("x") })).toBe("INVALID_VALUE");
    expect(reason({ type: "A", nested: [{ ok: [1, "a", null, true] }] })).toBe("OK");

    // JSON.parse は "__proto__" を own property として作る
    expect(reason(JSON.parse('{"type":"A","__proto__":{"polluted":true}}'))).toBe("FORBIDDEN_KEY");
    expect(reason({ type: "A", nested: { constructor: {} } })).toBe("FORBIDDEN_KEY");

    let deep: unknown = 1;
    for (let i = 0; i < CLIENT_ACTION_MAX_DEPTH; i++) deep = [deep];
    expect(reason({ type: "A", deep })).toBe("TOO_DEEP");
    expect(reason({ type: "A", deep: (deep as unknown[])[0] })).toBe("OK");
  });

  it("サイズ上限を超えると弾く", () => {
    expect(reason({ type: "A", s: "x".repeat(CLIENT_ACTION_MAX_BYTES) })).toBe("TOO_LARGE");
    expect(reason({ type: "A", s: "x".repeat(1000) })).toBe("OK");
  });

  it("サーバーが付与する playerId / timestamp はクライアントの値を捨て、コピーを返す", () => {
    const input = { type: "PLACE", index: 3, playerId: "attacker", timestamp: 1 };
    const r = sanitizeClientAction(input);
    expect(r).toEqual({ ok: true, action: { type: "PLACE", index: 3 } as BaseGameAction });
    if (r.ok) expect(r.action).not.toBe(input);
  });
});

describe("validateClientAction", () => {
  it("actionSchema のあるルールセットでは型・範囲を検証し、未知のキーを落とした値を返す", () => {
    const ok = validateClientAction(
      TicTacToeRuleset,
      { type: "PLACE", index: 4, extra: "x" },
      state,
    );
    expect(ok).toEqual({ ok: true, action: { type: "PLACE", index: 4 } });

    const bad = (input: unknown) => {
      const r = validateClientAction(TicTacToeRuleset, input, state);
      return r.ok ? "OK" : r.reason;
    };
    expect(bad({ type: "PLACE", index: "4" })).toBe("SCHEMA");
    expect(bad({ type: "PLACE", index: 1.5 })).toBe("SCHEMA");
    expect(bad({ type: "PLACE", index: 9 })).toBe("SCHEMA");
    expect(bad({ type: "PLACE" })).toBe("SCHEMA");
    expect(bad({ type: "JOIN" })).toBe("SCHEMA");
    expect(bad({ type: "PLACE", index: NaN })).toBe("INVALID_VALUE");
  });

  it("actionSchema のないルールセットでは構造の検査だけを行う", () => {
    const rules = { actionSchema: undefined };
    const r = validateClientAction(rules, { type: "ANY", index: "4" }, state);
    expect(r).toEqual({ ok: true, action: { type: "ANY", index: "4" } as BaseGameAction });
    expect(validateClientAction(rules, { type: 4 }, state).ok).toBe(false);
  });

  it("zod の safeParse 失敗はメッセージつきで SCHEMA になる", () => {
    const rules = { actionSchema: z.object({ type: z.literal("A"), n: z.number() }) };
    const r = validateClientAction(rules, { type: "A", n: "1" }, state);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("SCHEMA");
      expect(r.message).toContain("Action does not match schema");
    }
  });
});
