import { describe, expect, test } from "bun:test";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "@engine/backend/config";
import { extractBearerToken, signUserToken, verifyUserToken } from "@engine/backend/auth/token";

describe("auth/token", () => {
  test("signUserToken の発行物を verifyUserToken が userId に戻す", () => {
    const token = signUserToken("alice");
    expect(verifyUserToken(token)).toBe("alice");
    // 有効期限が付いている
    const decoded = jwt.decode(token) as { exp?: number; userId?: string };
    expect(decoded.userId).toBe("alice");
    expect(typeof decoded.exp).toBe("number");
  });

  test("別の鍵・改ざん・期限切れ・userId のないトークンは null", () => {
    expect(verifyUserToken(jwt.sign({ userId: "alice" }, "other-secret"))).toBeNull();
    expect(verifyUserToken(signUserToken("alice") + "x")).toBeNull();
    expect(
      verifyUserToken(jwt.sign({ userId: "alice" }, JWT_SECRET, { expiresIn: -1 })),
    ).toBeNull();
    expect(verifyUserToken(jwt.sign({ foo: "bar" }, JWT_SECRET))).toBeNull();
    expect(verifyUserToken(jwt.sign({ userId: "" }, JWT_SECRET))).toBeNull();
    expect(verifyUserToken("not a token")).toBeNull();
  });

  test("extractBearerToken", () => {
    expect(extractBearerToken("Bearer abc")).toBe("abc");
    expect(extractBearerToken("abc")).toBe("abc");
    expect(extractBearerToken("Bearer ")).toBeNull();
    expect(extractBearerToken("")).toBeNull();
    expect(extractBearerToken(undefined)).toBeNull();
  });
});
