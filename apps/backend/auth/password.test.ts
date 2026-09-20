import { describe, expect, test } from "bun:test";
import {
  hashPassword,
  validatePassword,
  validateUsername,
  verifyPassword,
} from "@engine/backend/auth/password";

describe("validateUsername", () => {
  test("英数字とアンダースコア 3〜20 文字を受け付ける", () => {
    expect(validateUsername("abc")).toBeNull();
    expect(validateUsername("Master_Gamer_2026")).toBeNull();
    expect(validateUsername("a".repeat(20))).toBeNull();
  });

  test("形式に合わないものは USERNAME_INVALID", () => {
    expect(validateUsername("ab")).toBe("USERNAME_INVALID");
    expect(validateUsername("a".repeat(21))).toBe("USERNAME_INVALID");
    expect(validateUsername("user name")).toBe("USERNAME_INVALID");
    expect(validateUsername("user-name")).toBe("USERNAME_INVALID");
    expect(validateUsername("ユーザー")).toBe("USERNAME_INVALID");
    expect(validateUsername(123)).toBe("USERNAME_INVALID");
    expect(validateUsername(undefined)).toBe("USERNAME_INVALID");
  });

  test("サーバーが内部で使う ID と衝突する名前は USERNAME_RESERVED", () => {
    expect(validateUsername("SPECTATOR")).toBe("USERNAME_RESERVED");
    expect(validateUsername("spectator")).toBe("USERNAME_RESERVED");
    expect(validateUsername("anonymous")).toBe("USERNAME_RESERVED");
    expect(validateUsername("bot_1_abc")).toBe("USERNAME_RESERVED");
    expect(validateUsername("Bot_x")).toBe("USERNAME_RESERVED");
    // 先頭以外なら bot_ を含んでもよい
    expect(validateUsername("robot_lover")).toBeNull();
  });
});

describe("validatePassword", () => {
  test("8 文字以上 128 文字以下", () => {
    expect(validatePassword("12345678")).toBeNull();
    expect(validatePassword("p".repeat(128))).toBeNull();
    expect(validatePassword("1234567")).toBe("PASSWORD_TOO_SHORT");
    expect(validatePassword("")).toBe("PASSWORD_TOO_SHORT");
    expect(validatePassword(undefined)).toBe("PASSWORD_TOO_SHORT");
    expect(validatePassword("p".repeat(129))).toBe("PASSWORD_TOO_LONG");
  });
});

describe("hashPassword / verifyPassword", () => {
  test("ハッシュは平文を含まず、同じ平文でも毎回異なり、検証は通る", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).not.toContain("correct horse battery");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(await hashPassword("correct horse battery")).not.toBe(hash);
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("correct horse batter", hash)).toBe(false);
  });
});
