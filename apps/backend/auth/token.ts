// apps/backend/auth/token.ts
//
// アクセストークン（JWT）の発行と検証。HTTP / Socket.io / gRPC のすべてがここを通る。
// ペイロードの `userId` はユーザー名（対局の席 ID として使われる値）。
import jwt from "jsonwebtoken";
import { JWT_SECRET, JWT_EXPIRES_IN } from "@engine/backend/config";

export interface UserTokenPayload {
  userId: string;
}

/** 認証手段（パスワード / 将来の OAuth）を問わず、ログインに成功したユーザーへ発行する */
export const signUserToken = (userId: string): string =>
  jwt.sign({ userId } satisfies UserTokenPayload, JWT_SECRET, {
    // 環境変数由来の string を ms の書式型（"24h" 等のテンプレート型）へ。書式の検証は jsonwebtoken が行う
    expiresIn: JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
  });

/** 署名と有効期限を確かめ、userId を返す。無効なら null */
export const verifyUserToken = (token: string): string | null => {
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (typeof decoded !== "object" || decoded === null) return null;
    const userId = (decoded as Partial<UserTokenPayload>).userId;
    return typeof userId === "string" && userId.length > 0 ? userId : null;
  } catch {
    return null;
  }
};

/** `Authorization: Bearer <token>` からトークンを取り出す（`Bearer` なしの生トークンも受ける） */
export const extractBearerToken = (header: string | undefined): string | null => {
  if (!header) return null;
  const trimmed = header.trim();
  const bearer = /^Bearer(?:\s+(.*))?$/i.exec(trimmed);
  const token = bearer ? (bearer[1] ?? "").trim() : trimmed;
  return token.length > 0 ? token : null;
};
