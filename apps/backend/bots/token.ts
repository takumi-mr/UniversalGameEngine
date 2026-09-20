// apps/backend/bots/token.ts
//
// ボットトークン。`ugeb_` + 32 バイトの乱数（base64url）。JWT ではなく不透明なトークンで、
// 検証はハッシュ（SHA-256）でリポジトリを引く（失効はレコードのハッシュを変えるだけ）。
// 十分に高エントロピーなので argon2 ではなく SHA-256 で足りる。
import { createHash, randomBytes } from "crypto";

export const BOT_TOKEN_PREFIX = "ugeb_";

export const generateBotToken = (): string =>
  BOT_TOKEN_PREFIX + randomBytes(32).toString("base64url");

export const isBotToken = (token: string): boolean => token.startsWith(BOT_TOKEN_PREFIX);

export const hashBotToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");
