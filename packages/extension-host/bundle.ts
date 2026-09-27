// packages/extension-host/bundle.ts
//
// ビルド済みの拡張機能（バンドル。形式は @engine/sdk/extension/bundle）を読み込む。
// 読み方（ファイル / URL）はホストごとに違うので、manifest と「エントリを import する関数」を受け取り、
// 検査（manifest の形式・SDK の互換・エントリの中身が manifest と一致するか）だけをここで行う。
// 登録は呼び出し側が registerExtensions で行う。
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import {
  isSdkCompatible,
  parseExtensionManifest,
  SDK_VERSION,
  type ExtensionManifest,
} from "@engine/sdk/extension/bundle";

export interface BundleSource {
  /** manifest.json の中身（未検査） */
  manifest: unknown;
  /** どちら向けのエントリを読むか（server: バックエンド・AI ワーカー、browser: フロント） */
  target: "server" | "browser";
  /** バンドルのルートからの相対パスのモジュールを import する */
  importEntry(path: string): Promise<unknown>;
}

export interface LoadedBundle {
  manifest: ExtensionManifest;
  extensions: AnyGameExtension[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * エントリ（import したモジュール）の default export を拡張機能の配列として検査する。
 * default export はゲームの配列（extensions/* の index.ts）か、ゲーム 1 つ（SDK の雛形）
 */
export function extensionsFromEntry(mod: unknown, id: string): AnyGameExtension[] {
  const exported = isRecord(mod) ? mod.default : undefined;
  const list = Array.isArray(exported) ? exported : isRecord(exported) ? [exported] : undefined;
  if (!list || list.length === 0) {
    throw new Error(`[extension] ${id}: the entry must default-export a game or an array of games`);
  }
  return list.map((ext, i) => {
    if (
      !isRecord(ext) ||
      typeof ext.type !== "string" ||
      typeof ext.version !== "string" ||
      !isRecord(ext.ruleset)
    ) {
      throw new Error(`[extension] ${id}: entry[${i}] is not a game definition`);
    }
    return ext as unknown as AnyGameExtension;
  });
}

/** バンドルを読み込んで検査する（登録はしない） */
export async function loadExtensionBundle(source: BundleSource): Promise<LoadedBundle> {
  const manifest = parseExtensionManifest(source.manifest);
  if (!isSdkCompatible(manifest.sdk, SDK_VERSION)) {
    throw new Error(
      `[extension] ${manifest.id}@${manifest.version} was built with SDK ${manifest.sdk}, ` +
        `which this host (SDK ${SDK_VERSION}) cannot run`,
    );
  }
  const entry = source.target === "server" ? manifest.serverEntry : manifest.entry;
  const extensions = extensionsFromEntry(await source.importEntry(entry), manifest.id);

  // manifest に書かれたゲームとエントリの中身が一致すること（一覧・配信は manifest を見て決めるため）
  const describe = (games: { type: string; version: string }[]) =>
    games
      .map((g) => `${g.type}@${g.version}`)
      .sort()
      .join(", ");
  const declared = describe(manifest.games);
  const actual = describe(extensions);
  if (declared !== actual) {
    throw new Error(
      `[extension] ${manifest.id}: manifest lists [${declared}] but the entry exports [${actual}]`,
    );
  }
  return { manifest, extensions };
}
