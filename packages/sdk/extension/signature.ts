// packages/sdk/extension/signature.ts
//
// ビルド済みの拡張機能（バンドル）の署名。ビルダー（uge-ext keygen / sign / pack --sign-key）が付け、ホストが検証する。
//
// 署名するのは manifest.json のバイト列そのもの（manifest.files に全ファイルの SHA-256 があるので、manifest に署名すれば
// バンドルの中身全部を守れる）。署名は manifest.json の隣の signature.json（manifest.files には載せない）:
//   { "format": 1, "alg": "Ed25519", "keyId": "<公開鍵の SHA-256 の先頭 16 桁>", "signature": "<base64>" }
// 鍵は Ed25519。秘密鍵は PKCS#8 の base64、公開鍵は 32 バイトの base64（ホストの EXTENSION_TRUSTED_KEYS に並べる）。
//
// 署名が表すのは「その鍵を持つ人（拡張機能のリポジトリの CI など）がこのバンドルを確かめた」ことで、中身が安全であることではない。
// 鍵はホストの外に置き、ホストは公開鍵だけを持つ（ホストが自動で署名すると、アップロードできる人なら何にでも署名をもらえる）。
// 実行時の依存を持たない（WebCrypto。Bun・Node 20+・ブラウザで動く）。
const ALG = "Ed25519";

/** バンドルのルートに置く署名のファイル名（manifest.files には載せない） */
export const SIGNATURE_FILE = "signature.json";

/** 署名の形式のバージョン。形式を変えたら上げる */
export const SIGNATURE_FORMAT = 1;

/** 署名する内容の頭に付ける文字列（同じ鍵の署名を、別の用途の署名と取り違えないように） */
const DOMAIN = new TextEncoder().encode("uge-extension-signature:v1\n");

export interface BundleSignature {
  format: typeof SIGNATURE_FORMAT;
  alg: typeof ALG;
  /** 署名した鍵（公開鍵の SHA-256 の先頭 16 桁の 16 進） */
  keyId: string;
  /** 署名（base64） */
  signature: string;
}

/** 信頼する公開鍵 */
export interface TrustedKey {
  /** 管理画面に出す名前（無ければ keyId） */
  name: string;
  keyId: string;
  /** 32 バイトの公開鍵 */
  publicKey: Uint8Array;
}

/** 署名の検証の結果 */
export type SignatureCheck =
  | { status: "trusted"; keyId: string; keyName: string }
  /** signature.json が無い */
  | { status: "unsigned" }
  /** 形式は正しいが、信頼する鍵の一覧に無い鍵で署名されている（鍵を外した・別の鍵） */
  | { status: "untrusted-key"; keyId: string }
  /** 署名の形式が壊れている・署名が manifest と合わない（書き換えられた） */
  | { status: "invalid"; keyId?: string; reason: string };

const subtle = (): SubtleCrypto => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("[signature] WebCrypto (crypto.subtle) is not available");
  return s;
};

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
}

export function fromBase64(text: string): Uint8Array {
  const raw = atob(text.trim());
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** BufferSource として渡す（TypeScript の Uint8Array<ArrayBufferLike> を ArrayBuffer に固定する） */
const buffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

/** 署名する内容（頭の文字列 + manifest.json のバイト列）。テストの道具が同期の署名（node:crypto）で同じものを作るときに使う */
export const signedBytes = (manifestBytes: Uint8Array): Uint8Array => {
  const out = new Uint8Array(DOMAIN.length + manifestBytes.length);
  out.set(DOMAIN, 0);
  out.set(manifestBytes, DOMAIN.length);
  return out;
};

/** 公開鍵（32 バイト）の keyId */
export async function keyIdOf(publicKey: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await subtle().digest("SHA-256", buffer(publicKey)));
  return [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 署名の鍵を作る（秘密鍵は PKCS#8 の base64、公開鍵は 32 バイトの base64） */
export async function generateSigningKey(): Promise<{
  privateKey: string;
  publicKey: string;
  keyId: string;
}> {
  const pair = (await subtle().generateKey({ name: ALG }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const privateKey = new Uint8Array(await subtle().exportKey("pkcs8", pair.privateKey));
  const publicKey = new Uint8Array(await subtle().exportKey("raw", pair.publicKey));
  return {
    privateKey: toBase64(privateKey),
    publicKey: toBase64(publicKey),
    keyId: await keyIdOf(publicKey),
  };
}

/** 秘密鍵（PKCS#8 の base64）を読み、署名する鍵と公開鍵を返す */
export async function importSigningKey(
  privateKeyBase64: string,
): Promise<{ key: CryptoKey; publicKey: Uint8Array; keyId: string }> {
  let pkcs8: Uint8Array;
  try {
    pkcs8 = fromBase64(privateKeyBase64);
  } catch {
    throw new Error("[signature] The signing key is not base64 (PKCS#8 from uge-ext keygen)");
  }
  const key = await subtle()
    .importKey("pkcs8", buffer(pkcs8), { name: ALG }, true, ["sign"])
    .catch(() => {
      throw new Error("[signature] The signing key is not an Ed25519 private key (PKCS#8)");
    });
  // 公開鍵は秘密鍵の JWK の x（base64url）
  const jwk = await subtle().exportKey("jwk", key);
  if (!jwk.x) throw new Error("[signature] Cannot derive the public key from the signing key");
  const publicKey = fromBase64(jwk.x.replace(/-/g, "+").replace(/_/g, "/").padEnd(44, "="));
  return { key, publicKey, keyId: await keyIdOf(publicKey) };
}

/** manifest.json のバイト列に署名する */
export async function signManifest(
  manifestBytes: Uint8Array,
  privateKeyBase64: string,
): Promise<BundleSignature> {
  const { key, keyId } = await importSigningKey(privateKeyBase64);
  const signature = new Uint8Array(
    await subtle().sign({ name: ALG }, key, buffer(signedBytes(manifestBytes))),
  );
  return { format: SIGNATURE_FORMAT, alg: ALG, keyId, signature: toBase64(signature) };
}

/**
 * 信頼する公開鍵の一覧を読む（ホストの EXTENSION_TRUSTED_KEYS）。カンマ・空白・改行で区切り、
 * 各項目は `<base64 の公開鍵>` か `<名前>:<base64 の公開鍵>`。読めない項目は例外（設定の誤りに気づけるように）
 */
export async function parseTrustedKeys(text: string | undefined): Promise<TrustedKey[]> {
  const entries = (text ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const keys: TrustedKey[] = [];
  for (const entry of entries) {
    const at = entry.indexOf(":");
    const name = at < 0 ? "" : entry.slice(0, at);
    const encoded = at < 0 ? entry : entry.slice(at + 1);
    let publicKey: Uint8Array;
    try {
      publicKey = fromBase64(encoded);
    } catch {
      throw new Error(`[signature] Trusted key "${entry}" is not base64`);
    }
    if (publicKey.length !== 32) {
      throw new Error(`[signature] Trusted key "${entry}" must be a 32-byte Ed25519 public key`);
    }
    const keyId = await keyIdOf(publicKey);
    keys.push({ name: name || keyId, keyId, publicKey });
  }
  return keys;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * バンドルの署名を確かめる。signature は signature.json を JSON.parse したもの（無ければ undefined）。
 * 例外は投げず、結果で返す
 */
export async function verifyBundleSignature(
  manifestBytes: Uint8Array,
  signature: unknown,
  trusted: readonly TrustedKey[],
): Promise<SignatureCheck> {
  if (signature === undefined) return { status: "unsigned" };
  if (
    !isRecord(signature) ||
    signature.format !== SIGNATURE_FORMAT ||
    signature.alg !== ALG ||
    typeof signature.keyId !== "string" ||
    typeof signature.signature !== "string"
  ) {
    return { status: "invalid", reason: `${SIGNATURE_FILE} is not a valid signature` };
  }
  const { keyId } = signature;
  const key = trusted.find((k) => k.keyId === keyId);
  if (!key) return { status: "untrusted-key", keyId };
  let sig: Uint8Array;
  try {
    sig = fromBase64(signature.signature);
  } catch {
    return { status: "invalid", keyId, reason: "The signature is not base64" };
  }
  const publicKey = await subtle().importKey("raw", buffer(key.publicKey), { name: ALG }, false, [
    "verify",
  ]);
  const ok = await subtle().verify(
    { name: ALG },
    publicKey,
    buffer(sig),
    buffer(signedBytes(manifestBytes)),
  );
  return ok
    ? { status: "trusted", keyId, keyName: key.name }
    : { status: "invalid", keyId, reason: "The signature does not match manifest.json" };
}
