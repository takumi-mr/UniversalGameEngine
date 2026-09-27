// apps/backend/extensions/installedBundles.ts
//
// このインスタンスが読み込んだビルド済みの拡張機能（バンドル）の管理。2 通りの入り方がある:
// - dir:   EXTENSIONS_DIR に手で置いたもの（起動時に読み込む。API では変更できない）
// - store: 管理画面からアップロードしたもの（リポジトリに保存し、各インスタンスが EXTENSIONS_CACHE_DIR に展開して読み込む）
//
// ストアのバンドルは無効化しても読み込んだままにする（読み込んだコードは取り除けず、既存の部屋はそのルールで続くため）。
// 無効なものは一覧（GET /extensions）に出さず、新しい部屋を作らせない（isGameTypeCreatable）。
// 別のインスタンスでのインストール・切り替えは "uge:extensions-changed" で届き、syncStoredBundles で追いつく。
// 知らないゲームの部屋・部屋作成に出会ったときも ensureGameType で追いつく（通知の取りこぼし対策）。
import { access } from "node:fs/promises";
import { join } from "node:path";
import { isSdkCompatible, SDK_VERSION, type ExtensionManifest } from "@engine/sdk/extension/bundle";
import { gameRegistry, registerExtensions } from "@engine/extension-host";
import type { ConformanceReport } from "@engine/shared/conformance/gameConformance";
import {
  EXTENSION_CONFORMANCE_TIMEOUT_MS,
  EXTENSION_MAX_BYTES,
  EXTENSIONS_CACHE_DIR,
  EXTENSIONS_DIR,
} from "@engine/backend/config";
import {
  ExtensionInstallError,
  unpackExtensionArchive,
  type UnpackedBundle,
} from "@engine/backend/extensions/archive";
import {
  cacheDirName,
  loadBundlesFromDir,
  readBundleAt,
  writeUnpackedBundle,
} from "@engine/backend/extensions/bundleLoader";
import { extensionRepo } from "@engine/backend/extensions/extensionStore";
import {
  ConformanceTimeoutError,
  runConformanceInWorker,
} from "@engine/backend/extensions/runConformance";
import type { StoredExtension } from "@engine/backend/extensions/types";
import { publishClusterEvent } from "@engine/backend/network/io";

export interface InstalledBundle {
  /** 配信 URL のキー（/extensions/files/<dirName>/...） */
  dirName: string;
  /** バンドルのディレクトリ（絶対パス） */
  root: string;
  manifest: ExtensionManifest;
  source: "dir" | "store";
  /** false なら一覧に出さず、新しい部屋を作らせない */
  enabled: boolean;
  /** store のときだけ */
  stored?: StoredExtension;
}

const bundles = new Map<string, InstalledBundle>();
let loading: Promise<InstalledBundle[]> | null = null;
// ストアとの同期・インストールは 1 つずつ行う（同じ拡張機能を二重に登録しないため）
let queue: Promise<unknown> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

const storeDirName = (record: Pick<StoredExtension, "manifest" | "sha256">) =>
  `store-${cacheDirName(record.manifest, record.sha256)}`;

function findStored(id: string): InstalledBundle | undefined {
  return [...bundles.values()].find((b) => b.source === "store" && b.manifest.id === id);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** ストアのバンドル 1 つを展開して読み込み、登録する */
async function loadStored(record: StoredExtension): Promise<InstalledBundle> {
  const dirName = storeDirName(record);
  const root = join(EXTENSIONS_CACHE_DIR, dirName);
  if (!(await exists(join(root, "manifest.json")))) {
    const archive = await extensionRepo.getArchive(record.id);
    if (!archive) throw new Error(`The archive of ${record.id} is missing in the store`);
    await writeUnpackedBundle(unpackExtensionArchive(archive, Number.MAX_SAFE_INTEGER), root);
  }
  const { manifest, extensions } = await readBundleAt(root);
  registerExtensions(extensions);
  const bundle: InstalledBundle = {
    dirName,
    root,
    manifest,
    source: "store",
    enabled: record.enabled,
    stored: record,
  };
  bundles.set(dirName, bundle);
  console.log(`🧩 Extension ${manifest.id}@${manifest.version} loaded from the store`);
  return bundle;
}

/**
 * ストアに追いつく: まだ読み込んでいないものを読み込み、有効・無効を反映する。
 * 読み込めないものはログを出して飛ばす
 */
export function syncStoredBundles(): Promise<void> {
  return serialized(async () => {
    let records: StoredExtension[];
    try {
      records = await extensionRepo.list();
    } catch (err) {
      console.error("[extensions] cannot list the stored extensions:", err);
      return;
    }
    for (const record of records) {
      const loaded = findStored(record.id);
      if (loaded) {
        loaded.enabled = record.enabled;
        loaded.stored = record;
        continue;
      }
      try {
        await loadStored(record);
      } catch (err) {
        console.error(`[extensions] ${record.id}: failed to load from the store:`, err);
      }
    }
  });
}

/**
 * 起動時: EXTENSIONS_DIR のバンドルとストアのバンドルを読み込んで登録する。何度呼んでも 1 回だけ
 */
export function loadInstalledBundles(dir: string = EXTENSIONS_DIR): Promise<InstalledBundle[]> {
  loading ??= (async () => {
    for (const loaded of await loadBundlesFromDir(dir)) {
      bundles.set(loaded.dirName, {
        dirName: loaded.dirName,
        root: loaded.root,
        manifest: loaded.manifest,
        source: "dir",
        enabled: true,
      });
    }
    await syncStoredBundles();
    return [...bundles.values()];
  })();
  return loading;
}

/** 読み込んだ全バンドル（無効なものも含む） */
export function listInstalledBundles(): readonly InstalledBundle[] {
  return [...bundles.values()];
}

export function getInstalledBundle(dirName: string): InstalledBundle | undefined {
  return bundles.get(dirName);
}

/** そのゲームを入れたバンドル（組み込みのゲームなら undefined） */
export function findBundleByGameType(type: string): InstalledBundle | undefined {
  return [...bundles.values()].find((b) => b.manifest.games.some((g) => g.type === type));
}

/** 新しい部屋を作ってよいゲームか（登録済みで、無効化したバンドルのゲームでない） */
export function isGameTypeCreatable(type: string): boolean {
  if (!gameRegistry.getDefinition(type)) return false;
  return findBundleByGameType(type)?.enabled ?? true;
}

/**
 * 知らないゲームなら、別のインスタンスでインストールされたかもしれないのでストアに追いつく。
 * 追いついた後に登録されていれば true
 */
export async function ensureGameType(type: string): Promise<boolean> {
  if (gameRegistry.getDefinition(type)) return true;
  await syncStoredBundles();
  return !!gameRegistry.getDefinition(type);
}

export interface InstallResult {
  bundle: InstalledBundle;
  reports: ConformanceReport[];
}

/** インストールの前に弾けるものを弾く（ストア・レジストリとの重なり、SDK の互換） */
async function precheck(unpacked: UnpackedBundle): Promise<void> {
  const { manifest } = unpacked;
  const existing = await extensionRepo.get(manifest.id);
  if (existing || findStored(manifest.id)) {
    throw new ExtensionInstallError(
      "ALREADY_INSTALLED",
      409,
      `${manifest.id} is already installed` +
        (existing && existing.version !== manifest.version
          ? ` (version ${existing.version}; upgrading an installed extension is not supported yet)`
          : ""),
    );
  }
  if (!isSdkCompatible(manifest.sdk, SDK_VERSION)) {
    throw new ExtensionInstallError(
      "INCOMPATIBLE_SDK",
      422,
      `${manifest.id} was built with SDK ${manifest.sdk}; this server runs SDK ${SDK_VERSION}`,
    );
  }
  const taken = manifest.games.filter((g) => gameRegistry.getDefinition(g.type)).map((g) => g.type);
  if (taken.length > 0) {
    throw new ExtensionInstallError(
      "TYPE_CONFLICT",
      409,
      `Game type already registered: ${taken.join(", ")}`,
    );
  }
}

/**
 * .ugex をインストールする: 検査 → 展開 → 適合性テスト（Worker・制限時間つき）→ 読み込み → ストアに保存 → 登録 → 他のインスタンスに通知。
 * 失敗は ExtensionInstallError（HTTP のステータスと code つき）
 */
export async function installExtension(
  archive: Uint8Array,
  installedBy: string,
): Promise<InstallResult> {
  // 起動時の読み込み（その中の syncStoredBundles も同じ順番待ちを使う）を順番待ちの外で済ませておく
  await loadInstalledBundles();
  return serialized(async () => {
    const unpacked = unpackExtensionArchive(archive, EXTENSION_MAX_BYTES);
    await precheck(unpacked);

    const record: StoredExtension = {
      id: unpacked.manifest.id,
      version: unpacked.manifest.version,
      manifest: unpacked.manifest,
      sha256: unpacked.sha256,
      enabled: true,
      installedBy,
      installedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const dirName = storeDirName(record);
    const root = join(EXTENSIONS_CACHE_DIR, dirName);
    await writeUnpackedBundle(unpacked, root);

    let reports: ConformanceReport[];
    try {
      reports = await runConformanceInWorker(root, EXTENSION_CONFORMANCE_TIMEOUT_MS);
    } catch (err) {
      if (err instanceof ConformanceTimeoutError) {
        throw new ExtensionInstallError("CONFORMANCE_TIMEOUT", 422, err.message);
      }
      throw new ExtensionInstallError(
        "LOAD_FAILED",
        422,
        `The bundle cannot be loaded on the server: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!reports.every((r) => r.ok)) {
      throw new ExtensionInstallError(
        "CONFORMANCE_FAILED",
        422,
        "The games did not pass the conformance tests",
        reports,
      );
    }

    // ここまで通ったものだけを、このインスタンスで読み込んで保存・登録する
    const { manifest, extensions } = await readBundleAt(root);
    if (!(await extensionRepo.create(record, archive))) {
      throw new ExtensionInstallError(
        "ALREADY_INSTALLED",
        409,
        `${manifest.id} is already installed`,
      );
    }
    registerExtensions(extensions);
    const bundle: InstalledBundle = {
      dirName,
      root,
      manifest,
      source: "store",
      enabled: true,
      stored: record,
    };
    bundles.set(dirName, bundle);
    publishClusterEvent("uge:extensions-changed", { id: manifest.id });
    console.log(`🧩 Extension ${manifest.id}@${manifest.version} installed by ${installedBy}`);
    return { bundle, reports };
  });
}

/** ストアのバンドルの有効・無効を切り替える。見つからなければ null */
export async function setExtensionEnabled(
  id: string,
  enabled: boolean,
): Promise<InstalledBundle | null> {
  const record = await extensionRepo.setEnabled(id, enabled);
  if (!record) return null;
  await syncStoredBundles();
  publishClusterEvent("uge:extensions-changed", { id });
  return findStored(id) ?? null;
}
