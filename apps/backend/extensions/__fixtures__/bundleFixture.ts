// apps/backend/extensions/__fixtures__/bundleFixture.ts
//
// テスト用に .ugex（ビルダーの出力と同じ形）を手で組み立てる。
// 中身は 2 人で交互に 1 を足し、5 になったら終わるゲーム。reduce の本体を差し替えて壊れたゲームも作れる。
// 既定でテスト用の鍵（TEST_TRUSTED_KEYS）で署名する。テストは EXTENSION_TRUSTED_KEYS に TEST_TRUSTED_KEYS を入れる。
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { zipSync } from "fflate";
import { BUNDLE_FORMAT, SDK_VERSION, type ExtensionManifest } from "@engine/sdk/extension/bundle";
import {
  SIGNATURE_FILE,
  SIGNATURE_FORMAT,
  signedBytes,
  toBase64,
  type BundleSignature,
} from "@engine/sdk/extension/signature";

/** 種（32 バイト）から Ed25519 の鍵を作る（PKCS#8 の DER は決まった頭 + 種） */
function testKey(seedByte: number) {
  const der = Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"),
    Buffer.alloc(32, seedByte),
  ]);
  const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  const publicKey = new Uint8Array(spki.subarray(spki.length - 32));
  const keyId = createHash("sha256").update(publicKey).digest("hex").slice(0, 16);
  return { privateKey, privateKeyBase64: der.toString("base64"), publicKey, keyId };
}

/** テスト用の信頼する鍵と、信頼しない（別の）鍵 */
export const TEST_KEY = testKey(1);
export const OTHER_KEY = testKey(2);
/** EXTENSION_TRUSTED_KEYS に入れる値（TEST_KEY だけを信頼する） */
export const TEST_TRUSTED_KEYS = `test:${toBase64(TEST_KEY.publicKey)}`;

/** manifest.json のバイト列への署名（signature.json の中身） */
export function signatureFor(
  manifestBytes: Uint8Array,
  key: ReturnType<typeof testKey> = TEST_KEY,
): Uint8Array {
  const signature: BundleSignature = {
    format: SIGNATURE_FORMAT,
    alg: "Ed25519",
    keyId: key.keyId,
    signature: sign(null, signedBytes(manifestBytes), key.privateKey).toString("base64"),
  };
  return new TextEncoder().encode(JSON.stringify(signature));
}

export interface BundleFixtureOptions {
  /** manifest.id（既定 @test/<type>） */
  id?: string;
  version?: string;
  sdk?: string;
  /** reduce の本体の前に差し込む文（例: "Math.random();"、"while (true) {}"） */
  reducePrelude?: string;
  /** ゲームのルールのバージョン（GameDefinition.version。既定 1.0.0） */
  rulesVersion?: string;
  /** ゲームの名前（版の区別をテストで見るため） */
  name?: string;
  /** 署名する鍵（既定 TEST_KEY）。false なら署名しない */
  signWith?: ReturnType<typeof testKey> | false;
}

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

function serverEntry(
  type: string,
  reducePrelude: string,
  rulesVersion: string,
  name: string,
): string {
  return `
const { z } = await globalThis.__UGE_SHARED__.import("zod");
const turnOf = (s) => s.activePlayers?.[0] ?? s.players?.["1"];
const ruleset = {
  usesRng: false,
  actionSchema: z.object({ type: z.literal("ADD") }),
  getInitialState: () => ({ status: "WAITING", players: { "1": null, "2": null }, activePlayers: [], count: 0 }),
  isValidAction: (s, a) => s.status === "PLAYING" && a.type === "ADD" && turnOf(s) === a.playerId,
  reduce: (s) => {
    ${reducePrelude}
    const ps = Object.values(s.players);
    const next = turnOf(s) === ps[0] ? ps[1] : ps[0];
    const count = s.count + 1;
    return { ...s, count, activePlayers: count >= 5 ? [] : [next], status: count >= 5 ? "FINISHED" : s.status };
  },
  checkWinCondition: (s) => ({ isFinished: s.count >= 5 }),
  getLegalActions: (s, pid) => (s.status === "PLAYING" && turnOf(s) === pid ? [{ type: "ADD", playerId: pid }] : []),
};
export default [{ type: ${JSON.stringify(type)}, version: ${JSON.stringify(rulesVersion)}, name: ${JSON.stringify(name)}, description: "count to 5", emoji: "🔢", minPlayers: 2, maxPlayers: 2, ruleset }];
`;
}

/** バンドルのファイル（manifest.json を除く）と manifest を作る */
export function bundleFiles(
  type: string,
  options: BundleFixtureOptions = {},
): { manifest: ExtensionManifest; files: Record<string, Uint8Array> } {
  const encoder = new TextEncoder();
  const rulesVersion = options.rulesVersion ?? "1.0.0";
  const name = options.name ?? "Counter";
  const entry = encoder.encode(serverEntry(type, options.reducePrelude ?? "", rulesVersion, name));
  const files: Record<string, Uint8Array> = {
    "index.js": entry,
    "server/index.js": entry,
    "index.css": encoder.encode(".counter{}"),
  };
  const manifest: ExtensionManifest = {
    format: BUNDLE_FORMAT,
    id: options.id ?? `@test/${type}`,
    version: options.version ?? "1.0.0",
    sdk: options.sdk ?? SDK_VERSION,
    entry: "index.js",
    serverEntry: "server/index.js",
    styles: ["index.css"],
    games: [{ type, version: rulesVersion, name }],
    files: Object.fromEntries(Object.entries(files).map(([path, data]) => [path, sha256(data)])),
  };
  return { manifest, files };
}

/**
 * zip にする。extra で manifest の後から中身を差し替え・追加できる（改ざんのテスト用）。
 * signWith を渡すと manifest.json に署名した signature.json を入れる
 */
export function zipBundle(
  manifest: unknown,
  files: Record<string, Uint8Array>,
  extra: Record<string, Uint8Array> = {},
  signWith?: ReturnType<typeof testKey>,
): Uint8Array {
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  return zipSync({
    "manifest.json": manifestBytes,
    ...(signWith ? { [SIGNATURE_FILE]: signatureFor(manifestBytes, signWith) } : {}),
    ...files,
    ...extra,
  });
}

/** 正しい .ugex（既定でテスト用の鍵で署名する） */
export function bundleFixture(type: string, options: BundleFixtureOptions = {}) {
  const { manifest, files } = bundleFiles(type, options);
  const signWith = options.signWith === false ? undefined : (options.signWith ?? TEST_KEY);
  return { manifest, archive: zipBundle(manifest, files, {}, signWith) };
}
