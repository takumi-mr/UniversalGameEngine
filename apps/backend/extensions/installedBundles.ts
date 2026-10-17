// apps/backend/extensions/installedBundles.ts
//
// このインスタンスが読み込んだビルド済みの拡張機能（バンドル）の管理。2 通りの入り方がある:
// - dir:   EXTENSIONS_DIR に手で置いたもの（起動時に読み込む。API では変更できない）
// - store: 管理画面からアップロードしたもの（リポジトリに保存し、各インスタンスが EXTENSIONS_CACHE_DIR に展開して読み込む）
//
// ストアの拡張機能は版（manifest.version）を複数持てる。新しい版をアップロードするとそれが現行になり、
// 古い版は作成済みの部屋・リプレイのために読み込んだままにする（ゲームのレジストリがルールのバージョンごとに定義を持つ）。
// 管理画面から現行の版を戻す（activateVersion）こともできる。
// 無効化（setExtensionEnabled）は一覧（GET /extensions の active）から外し、新しい部屋を作らせないだけ
// （読み込んだコードは取り除けず、既存の部屋はそのルールで続くため）。
// 別のインスタンスでのインストール・切り替えは "uge:extensions-changed" で届き、syncStoredBundles で追いつく。
// 知らないゲーム（の版）の部屋・部屋作成に出会ったときも ensureGameType で追いつく（通知の取りこぼし対策）。
import { access } from "node:fs/promises";
import { join } from "node:path";
import { compareRulesVersions, type AnyGameDefinition } from "@engine/sdk";
import { isSdkCompatible, SDK_VERSION, type ExtensionManifest } from "@engine/sdk/extension/bundle";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { gameRegistry, registerExtensions, setCurrentExtensions } from "@engine/extension-host";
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
import { cacheDirName, writeUnpackedBundle } from "@engine/backend/extensions/bundleLoader";
import { loadBundlesFromDir, readBundleAt } from "@engine/extension-host/bundleDir";
import { extensionRepo } from "@engine/backend/extensions/extensionStore";
import {
  ConformanceTimeoutError,
  runConformanceInWorker,
} from "@engine/backend/extensions/runConformance";
import type { ExtensionState, StoredExtension } from "@engine/backend/extensions/types";
import { publishClusterEvent } from "@engine/backend/network/io";

export interface InstalledBundle {
  /** 配信 URL のキー（/extensions/files/<dirName>/...） */
  dirName: string;
  /** バンドルのディレクトリ（絶対パス） */
  root: string;
  manifest: ExtensionManifest;
  /** このバンドルの中身（ゲームの定義） */
  extensions: AnyGameExtension[];
  source: "dir" | "store";
  /** 拡張機能（id）が有効か。false なら一覧に出さず、新しい部屋を作らせない */
  enabled: boolean;
  /** その拡張機能の現行の版か（新しい部屋に使う） */
  active: boolean;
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

/** その拡張機能（id）の読み込み済みの版（古い順） */
function versionsOf(id: string): InstalledBundle[] {
  return [...bundles.values()]
    .filter((b) => b.source === "store" && b.manifest.id === id)
    .sort((a, b) => compareRulesVersions(a.manifest.version, b.manifest.version));
}

function findStored(id: string, version: string): InstalledBundle | undefined {
  return versionsOf(id).find((b) => b.manifest.version === version);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * そのゲーム（type）を持っているのは誰か: 拡張機能の id、組み込み（"builtin"）、まだ誰も持っていない（undefined）。
 * 同じ id の別の版だけが、同じ type の新しい版を登録できる
 */
function ownerOfType(type: string): string | undefined {
  if (!gameRegistry.getDefinition(type)) return undefined;
  const bundle = [...bundles.values()].find((b) => b.extensions.some((e) => e.type === type));
  return bundle ? bundle.manifest.id : "builtin";
}

function assertTypesAvailable(manifest: ExtensionManifest): void {
  const taken = manifest.games
    .map((g) => g.type)
    .filter((type) => {
      const owner = ownerOfType(type);
      return owner !== undefined && owner !== manifest.id;
    });
  if (taken.length > 0) {
    throw new ExtensionInstallError(
      "TYPE_CONFLICT",
      409,
      `Game type already registered by another extension: ${taken.join(", ")}`,
    );
  }
}

/** ストアの版 1 つを展開して読み込み、（現行にはせずに）登録する */
async function loadStored(record: StoredExtension): Promise<InstalledBundle> {
  const dirName = storeDirName(record);
  const root = join(EXTENSIONS_CACHE_DIR, dirName);
  if (!(await exists(join(root, "manifest.json")))) {
    const archive = await extensionRepo.getArchive(record.id, record.version);
    if (!archive) throw new Error(`The archive of ${record.id}@${record.version} is missing`);
    await writeUnpackedBundle(unpackExtensionArchive(archive, Number.MAX_SAFE_INTEGER), root);
  }
  const { manifest, extensions } = await readBundleAt(root);
  assertTypesAvailable(manifest);
  registerExtensions(extensions, { allowVersions: true, makeCurrent: false });
  const bundle: InstalledBundle = {
    dirName,
    root,
    manifest,
    extensions,
    source: "store",
    enabled: true,
    active: false,
    stored: record,
  };
  bundles.set(dirName, bundle);
  console.log(`🧩 Extension ${manifest.id}@${manifest.version} loaded from the store`);
  return bundle;
}

/** 拡張機能ごとの状態（有効・現行の版）を、読み込み済みの版とレジストリの現行に反映する */
function applyState(id: string, state: ExtensionState | undefined): void {
  const versions = versionsOf(id);
  if (versions.length === 0) return;
  const active =
    versions.find((b) => b.manifest.version === state?.activeVersion) ?? versions.at(-1)!;
  for (const bundle of versions) {
    bundle.enabled = state?.enabled ?? true;
    bundle.active = bundle === active;
  }
  setCurrentExtensions(active.extensions);
}

/**
 * ストアに追いつく: まだ読み込んでいない版を読み込み、有効・無効と現行の版を反映する。
 * 読み込めないものはログを出して飛ばす
 */
export function syncStoredBundles(): Promise<void> {
  return serialized(async () => {
    let records: StoredExtension[];
    let states: ExtensionState[];
    try {
      [records, states] = await Promise.all([
        extensionRepo.listVersions(),
        extensionRepo.listStates(),
      ]);
    } catch (err) {
      console.error("[extensions] cannot list the stored extensions:", err);
      return;
    }
    records.sort((a, b) => compareRulesVersions(a.version, b.version));
    for (const record of records) {
      if (findStored(record.id, record.version)) continue;
      try {
        await loadStored(record);
      } catch (err) {
        console.error(`[extensions] ${record.id}@${record.version}: failed to load:`, err);
      }
    }
    const byId = new Map(states.map((s) => [s.id, s]));
    for (const id of new Set(records.map((r) => r.id))) applyState(id, byId.get(id));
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
        extensions: loaded.extensions,
        source: "dir",
        enabled: true,
        active: true,
      });
    }
    await syncStoredBundles();
    return [...bundles.values()];
  })();
  return loading;
}

/** 読み込んだ全バンドル（無効なもの・現行でない版も含む） */
export function listInstalledBundles(): readonly InstalledBundle[] {
  return [...bundles.values()];
}

export function getInstalledBundle(dirName: string): InstalledBundle | undefined {
  return bundles.get(dirName);
}

/** その定義を入れたバンドル（組み込みのゲームなら undefined） */
export function findBundleForDefinition(def: AnyGameDefinition): InstalledBundle | undefined {
  return [...bundles.values()].find((b) => b.extensions.some((e) => (e as unknown) === def));
}

/** そのゲームの現行の定義を入れたバンドル（組み込みのゲームなら undefined） */
export function findBundleByGameType(type: string): InstalledBundle | undefined {
  const def = gameRegistry.getDefinition(type);
  return def ? findBundleForDefinition(def) : undefined;
}

/** 新しい部屋を作ってよいゲームか（登録済みで、現行の版の拡張機能が無効でない） */
export function isGameTypeCreatable(type: string): boolean {
  if (!gameRegistry.getDefinition(type)) return false;
  return findBundleByGameType(type)?.enabled ?? true;
}

/**
 * そのゲーム（rulesVersion を渡せば、その版を動かせる定義）が無ければ、別のインスタンスでインストールされたかもしれないので
 * ストアに追いつく。追いついた後に見つかれば true
 */
export async function ensureGameType(type: string, rulesVersion?: string): Promise<boolean> {
  if (gameRegistry.resolveDefinition(type, rulesVersion)) return true;
  await syncStoredBundles();
  return !!gameRegistry.resolveDefinition(type, rulesVersion);
}

export interface InstallResult {
  bundle: InstalledBundle;
  reports: ConformanceReport[];
}

/** インストールの前に弾けるものを弾く（同じ版・古い版、他の拡張機能と重なる type、SDK の互換） */
async function precheck(unpacked: UnpackedBundle): Promise<void> {
  const { manifest } = unpacked;
  const stored = (await extensionRepo.listVersions()).filter((r) => r.id === manifest.id);
  const known = new Set([
    ...stored.map((r) => r.version),
    ...versionsOf(manifest.id).map((b) => b.manifest.version),
  ]);
  if (known.has(manifest.version)) {
    throw new ExtensionInstallError(
      "ALREADY_INSTALLED",
      409,
      `${manifest.id}@${manifest.version} is already installed`,
    );
  }
  const newest = [...known].sort(compareRulesVersions).at(-1);
  if (newest && compareRulesVersions(manifest.version, newest) < 0) {
    throw new ExtensionInstallError(
      "VERSION_NOT_NEWER",
      409,
      `${manifest.id}@${manifest.version} is older than the installed ${newest} (activate an installed version instead)`,
    );
  }
  if (!isSdkCompatible(manifest.sdk, SDK_VERSION)) {
    throw new ExtensionInstallError(
      "INCOMPATIBLE_SDK",
      422,
      `${manifest.id} was built with SDK ${manifest.sdk}; this server runs SDK ${SDK_VERSION}`,
    );
  }
  assertTypesAvailable(manifest);
}

/**
 * .ugex をインストールする（同じ拡張機能の新しい版なら更新）:
 * 検査 → 展開 → 適合性テスト（Worker・制限時間つき）→ 読み込み → ストアに保存 → 登録して現行にする → 他のインスタンスに通知。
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
      installedBy,
      installedAt: new Date().toISOString(),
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
    if (!(await extensionRepo.createVersion(record, archive))) {
      throw new ExtensionInstallError(
        "ALREADY_INSTALLED",
        409,
        `${manifest.id}@${manifest.version} is already installed`,
      );
    }
    const previous = await extensionRepo.getState(manifest.id);
    const state: ExtensionState = {
      id: manifest.id,
      enabled: previous?.enabled ?? true,
      activeVersion: manifest.version,
      updatedAt: new Date().toISOString(),
    };
    await extensionRepo.putState(state);
    registerExtensions(extensions, { allowVersions: true, makeCurrent: false });
    const bundle: InstalledBundle = {
      dirName,
      root,
      manifest,
      extensions,
      source: "store",
      enabled: state.enabled,
      active: false,
      stored: record,
    };
    bundles.set(dirName, bundle);
    applyState(manifest.id, state);
    publishClusterEvent("uge:extensions-changed", { id: manifest.id });
    const verb = previous ? `upgraded to ${manifest.version}` : "installed";
    console.log(`🧩 Extension ${manifest.id}@${manifest.version} ${verb} by ${installedBy}`);
    return { bundle, reports };
  });
}

/** 拡張機能の状態を書き換えて反映し、他のインスタンスに知らせる。拡張機能が無ければ null */
async function updateState(
  id: string,
  patch: Partial<Pick<ExtensionState, "enabled" | "activeVersion">>,
): Promise<InstalledBundle | null> {
  await loadInstalledBundles();
  const result = await serialized(async () => {
    const versions = versionsOf(id);
    if (versions.length === 0) return null;
    const current = (await extensionRepo.getState(id)) ?? {
      id,
      enabled: true,
      activeVersion: versions.at(-1)!.manifest.version,
      updatedAt: new Date().toISOString(),
    };
    const next: ExtensionState = { ...current, ...patch, updatedAt: new Date().toISOString() };
    if (!versions.some((b) => b.manifest.version === next.activeVersion)) return null;
    await extensionRepo.putState(next);
    applyState(id, next);
    return versions.find((b) => b.active) ?? null;
  });
  if (result) publishClusterEvent("uge:extensions-changed", { id });
  return result;
}

/** 拡張機能の有効・無効を切り替える。見つからなければ null */
export function setExtensionEnabled(id: string, enabled: boolean): Promise<InstalledBundle | null> {
  return updateState(id, { enabled });
}

/** インストール済みの版を現行にする（戻す）。拡張機能・版が見つからなければ null */
export function activateVersion(id: string, version: string): Promise<InstalledBundle | null> {
  return updateState(id, { activeVersion: version });
}
