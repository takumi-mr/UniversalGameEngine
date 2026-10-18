// packages/extension-host/trust.ts
//
// ビルド済みの拡張機能（バンドル）を信頼するかの判定。ホストは署名（@engine/sdk/extension/signature）を確かめ、
// 信頼する鍵（EXTENSION_TRUSTED_KEYS）で署名されたものだけを読み込む。インストール時（apps/backend）と、
// 読み込むたび（ストア・EXTENSIONS_DIR・AI ワーカー・学習サーバー。readBundleAt）の両方で確かめるので、
// ストアやディスクを書き換えられても、鍵を外しても、信頼しないバンドルは動かない。
//
//   EXTENSION_TRUSTED_KEYS    信頼する公開鍵（`uge-ext keygen` が出す）。カンマ・空白区切り、`名前:base64` か `base64`
//   EXTENSION_ALLOW_UNSIGNED  `true` なら署名の無いバンドルも読む（手元での開発用。本番では設定しない）。
//                             署名があって合わないもの・知らない鍵のものは、これを付けても読まない
import {
  parseTrustedKeys,
  verifyBundleSignature,
  type TrustedKey,
} from "@engine/sdk/extension/signature";

export interface TrustPolicy {
  keys: readonly TrustedKey[];
  allowUnsigned: boolean;
}

/** 署名の判定で読み込まない理由 */
export type TrustRejectCode = "UNSIGNED" | "UNTRUSTED_KEY" | "INVALID_SIGNATURE";

export class BundleTrustError extends Error {
  readonly code: TrustRejectCode;
  readonly keyId?: string;
  constructor(code: TrustRejectCode, message: string, keyId?: string) {
    super(message);
    this.name = "BundleTrustError";
    this.code = code;
    this.keyId = keyId;
  }
}

/** 読み込んでよいバンドルの署名 */
export type BundleTrust =
  | { status: "trusted"; keyId: string; keyName: string }
  /** 署名は無いが、EXTENSION_ALLOW_UNSIGNED で読んだ */
  | { status: "unsigned-allowed" };

const enabled = (raw: string | undefined) => ["1", "true"].includes((raw ?? "").toLowerCase());

let cached: { source: string; policy: Promise<TrustPolicy> } | null = null;

/** 環境変数の判定の設定（同じ値なら読み直さない。テストで環境変数を変えたら読み直す） */
export function trustPolicyFromEnv(
  env: Record<string, string | undefined> = process.env,
): Promise<TrustPolicy> {
  const source = `${env.EXTENSION_TRUSTED_KEYS ?? ""}\n${env.EXTENSION_ALLOW_UNSIGNED ?? ""}`;
  if (cached?.source !== source) {
    cached = {
      source,
      policy: parseTrustedKeys(env.EXTENSION_TRUSTED_KEYS).then((keys) => ({
        keys,
        allowUnsigned: enabled(env.EXTENSION_ALLOW_UNSIGNED),
      })),
    };
  }
  return cached.policy;
}

/**
 * バンドルを信頼するかを判定する。読み込んでよければ署名の情報、だめなら BundleTrustError。
 * signature は signature.json を JSON.parse したもの（無ければ undefined）
 */
export async function checkBundleTrust(
  manifestBytes: Uint8Array,
  signature: unknown,
  policy: TrustPolicy,
): Promise<BundleTrust> {
  const check = await verifyBundleSignature(manifestBytes, signature, policy.keys);
  switch (check.status) {
    case "trusted":
      return check;
    case "unsigned":
      if (policy.allowUnsigned) return { status: "unsigned-allowed" };
      throw new BundleTrustError(
        "UNSIGNED",
        "The extension is not signed (sign it with `uge-ext sign` using a key listed in EXTENSION_TRUSTED_KEYS)",
      );
    case "untrusted-key":
      throw new BundleTrustError(
        "UNTRUSTED_KEY",
        `The extension is signed with a key that this host does not trust (key ${check.keyId})`,
        check.keyId,
      );
    case "invalid":
      throw new BundleTrustError(
        "INVALID_SIGNATURE",
        `The signature is invalid: ${check.reason}`,
        check.keyId,
      );
  }
}

/** signature.json の中身（無ければ undefined。JSON でなければ壊れた署名として扱う値） */
export function parseSignatureFile(bytes: Uint8Array | undefined): unknown {
  if (!bytes) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return { invalid: true };
  }
}
