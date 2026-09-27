// packages/sdk/extension/loader.ts
//
// ビルド済みの拡張機能（バンドル。形式は ./bundle）を読み込んで検査する。ホスト（バックエンド・AI ワーカー・フロント）と
// ビルダー（ビルド後の確認・uge-ext check）が共通で使うので、実行時の依存を持たない。
// 読み方（ファイル / URL）は呼び出し側ごとに違うので、manifest と「エントリを import する関数」を受け取り、
// 検査（manifest の形式・SDK の互換・エントリの中身が manifest と一致するか）だけをここで行う。登録は呼び出し側が行う。
import type { AnyGameDefinition } from "@engine/sdk/GameDefinition";
import {
  isSdkCompatible,
  parseExtensionManifest,
  SDK_VERSION,
  type ExtensionManifest,
} from "@engine/sdk/extension/bundle";

export interface BundleSource {
  /** manifest.json の中身（未検査） */
  manifest: unknown;
  /** どちら向けのエントリを読むか（server: バックエンド・AI ワーカー・ビルダー、browser: フロント） */
  target: "server" | "browser";
  /** バンドルのルートからの相対パスのモジュールを import する */
  importEntry(path: string): Promise<unknown>;
  /** 読み込む側の SDK のバージョン（既定はこの SDK の SDK_VERSION） */
  hostSdkVersion?: string;
}

/**
 * 読み込んだバンドル。T はゲームの定義の型（ホストは画面の定義も持つ拡張機能の型 AnyGameExtension を指定する。
 * 中身は構造だけを検査するので、T の詳細は呼び出し側の責任）
 */
export interface LoadedBundle<T extends AnyGameDefinition = AnyGameDefinition> {
  manifest: ExtensionManifest;
  extensions: T[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * エントリ（import したモジュール）の default export をゲームの定義の配列として検査する。
 * default export はゲームの配列（extensions/* の index.ts）か、ゲーム 1 つ（SDK の雛形）
 */
export function extensionsFromEntry<T extends AnyGameDefinition = AnyGameDefinition>(
  mod: unknown,
  id: string,
): T[] {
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
    // 構造は上で確かめた。ゲームごとの型はエントリの外からは分からないので、呼び出し側の型に合わせる
    return ext as unknown as T;
  });
}

/** バンドルを読み込んで検査する（登録はしない） */
export async function loadExtensionBundle<T extends AnyGameDefinition = AnyGameDefinition>(
  source: BundleSource,
): Promise<LoadedBundle<T>> {
  const manifest = parseExtensionManifest(source.manifest);
  const hostSdk = source.hostSdkVersion ?? SDK_VERSION;
  if (!isSdkCompatible(manifest.sdk, hostSdk)) {
    throw new Error(
      `[extension] ${manifest.id}@${manifest.version} was built with SDK ${manifest.sdk}, ` +
        `which this host (SDK ${hostSdk}) cannot run`,
    );
  }
  const entry = source.target === "server" ? manifest.serverEntry : manifest.entry;
  const extensions = extensionsFromEntry<T>(await source.importEntry(entry), manifest.id);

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
