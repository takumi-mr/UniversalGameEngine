// apps/backend/extensions/__fixtures__/bundleFixture.ts
//
// テスト用に .ugex（ビルダーの出力と同じ形）を手で組み立てる。
// 中身は 2 人で交互に 1 を足し、5 になったら終わるゲーム。reduce の本体を差し替えて壊れたゲームも作れる。
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { BUNDLE_FORMAT, SDK_VERSION, type ExtensionManifest } from "@engine/sdk/extension/bundle";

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

/** zip にする。extra で manifest の後から中身を差し替え・追加できる（改ざんのテスト用） */
export function zipBundle(
  manifest: unknown,
  files: Record<string, Uint8Array>,
  extra: Record<string, Uint8Array> = {},
): Uint8Array {
  return zipSync({
    "manifest.json": new TextEncoder().encode(JSON.stringify(manifest)),
    ...files,
    ...extra,
  });
}

/** 正しい .ugex */
export function bundleFixture(type: string, options: BundleFixtureOptions = {}) {
  const { manifest, files } = bundleFiles(type, options);
  return { manifest, archive: zipBundle(manifest, files) };
}
