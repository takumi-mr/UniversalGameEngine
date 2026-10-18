// apps/backend/extensions/installedBundles.ts
//
// このインスタンスが読み込んだビルド済みの拡張機能（バンドル）の管理。2 通りの入り方がある:
// - dir:   EXTENSIONS_DIR に手で置いたもの（起動時に読み込む。API では変更できない）
// - store: 管理画面からアップロードしたもの（リポジトリに保存し、各インスタンスが EXTENSIONS_CACHE_DIR に展開して読み込む）
//
// どちらも信頼する鍵（EXTENSION_TRUSTED_KEYS）で署名されたものだけを読み込む（@engine/extension-host/trust）。
// 署名が無い・知らない鍵・壊れている・読み込めない・止めたバンドルは読まず、理由つきで rejected に残して管理画面に出す。
//
// ストアの拡張機能は版（manifest.version）を複数持てる。新しい版をアップロードするとそれが現行になり、
// 古い版は作成済みの部屋・リプレイのために読み込んだままにする（ゲームのレジストリがルールのバージョンごとに定義を持つ）。
// 管理画面から現行の版を戻す（activateVersion）こともできる。
// 無効化（setExtensionEnabled）は一覧（GET /extensions の active）から外し、新しい部屋を作らせないだけ
// （既存の部屋はそのルールで続く）。
// 版を止める（setVersionRevoked）と、その版を読み込まない。読み込み済みなら登録から外し、その版のゲームの部屋の
// キャッシュを捨てる（部屋はその版を動かせる別の版（メジャーが同じ）があればそれで続き、無ければ復元できない）。
// 別のインスタンスでのインストール・切り替え・停止は "uge:extensions-changed" で届き、syncStoredBundles で追いつく。
// 知らないゲーム（の版）の部屋・部屋作成に出会ったときも ensureGameType で追いつく（通知の取りこぼし対策）。
import { access } from "node:fs/promises";
import { join } from "node:path";
import { compareRulesVersions, type AnyGameDefinition } from "@engine/sdk";
import { isSdkCompatible, SDK_VERSION, type ExtensionManifest } from "@engine/sdk/extension/bundle";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import {
  gameRegistry,
  registerExtensions,
  setCurrentExtensions,
  unregisterExtensions,
} from "@engine/extension-host";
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
import {
  BundleTrustError,
  checkBundleTrust,
  parseSignatureFile,
  trustPolicyFromEnv,
  type BundleTrust,
  type TrustRejectCode,
} from "@engine/extension-host/trust";
import { extensionRepo } from "@engine/backend/extensions/extensionStore";
import {
  ConformanceTimeoutError,
  runConformanceInWorker,
} from "@engine/backend/extensions/runConformance";
import type {
  ExtensionState,
  RevokedVersion,
  StoredExtension,
} from "@engine/backend/extensions/types";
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
  /** 署名（誰の鍵か） */
  trust: BundleTrust;
  /** store のときだけ */
  stored?: StoredExtension;
}

/**
 * 読み込まなかった理由: 署名（UNSIGNED / UNTRUSTED_KEY / INVALID_SIGNATURE）、止めた版（REVOKED）、
 * それ以外の読み込みの失敗（LOAD_FAILED。壊れたバンドル・SDK の非互換など）
 */
export type RejectionCode = TrustRejectCode | "REVOKED" | "LOAD_FAILED";

/** 読み込まなかったバンドル（管理画面に理由を出す） */
export interface RejectedBundle {
  source: "dir" | "store";
  /** dir ならディレクトリ名、store なら版のキャッシュの名前 */
  dirName: string;
  /** manifest が読めなければ undefined（dir の壊れたバンドル） */
  manifest?: ExtensionManifest;
  stored?: StoredExtension;
  code: RejectionCode;
  message: string;
  /** 署名の鍵（UNTRUSTED_KEY・INVALID_SIGNATURE） */
  keyId?: string;
  /** REVOKED のとき */
  revoked?: RevokedVersion;
}

const bundles = new Map<string, InstalledBundle>();
/** 読み込まなかったバンドル（キーは rejectedKey） */
const rejected = new Map<string, RejectedBundle>();
let loading: Promise<InstalledBundle[]> | null = null;
// ストアとの同期・インストールは 1 つずつ行う（同じ拡張機能を二重に登録しないため）
let queue: Promise<unknown> = Promise.resolve();

/** 版を止めて登録から外したときに呼ぶ（その版のゲームの部屋のキャッシュを捨てる。sessionStore が登録する） */
type UnloadListener = (extensions: readonly AnyGameExtension[]) => void;
const unloadListeners = new Set<UnloadListener>();

export function onExtensionsUnloaded(listener: UnloadListener): () => void {
  unloadListeners.add(listener);
  return () => unloadListeners.delete(listener);
}

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

const storeDirName = (record: Pick<StoredExtension, "manifest" | "sha256">) =>
  `store-${cacheDirName(record.manifest, record.sha256)}`;

const rejectedKey = (source: "dir" | "store", name: string) => `${source}:${name}`;
const storeKey = (id: string, version: string) => rejectedKey("store", `${id}@${version}`);

/** 読み込めなかった理由 */
function rejectionOf(err: unknown): Pick<RejectedBundle, "code" | "message" | "keyId"> {
  if (err instanceof BundleTrustError) {
    return { code: err.code, message: err.message, keyId: err.keyId };
  }
  return { code: "LOAD_FAILED", message: err instanceof Error ? err.message : String(err) };
}

/** その拡張機能（id）の読み込み済みの版（古い順） */
function versionsOf(id: string): InstalledBundle[] {
  return [...bundles.values()]
    .filter((b) => b.source === "store" && b.manifest.id === id)
    .sort((a, b) => compareRulesVersions(a.manifest.version, b.manifest.version));
}

function findStored(id: string, version: string): InstalledBundle | undefined {
  return versionsOf(id).find((b) => b.manifest.version === version);
}

const revocationOf = (state: ExtensionState | null | undefined, version: string) =>
  state?.revoked?.find((r) => r.version === version);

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

/** ストアの版 1 つを展開して読み込み、（現行にはせずに）登録する。読み込めなければ rejected に残して例外 */
async function loadStored(record: StoredExtension): Promise<InstalledBundle> {
  const dirName = storeDirName(record);
  const root = join(EXTENSIONS_CACHE_DIR, dirName);
  const key = storeKey(record.id, record.version);
  try {
    if (!(await exists(join(root, "manifest.json")))) {
      const archive = await extensionRepo.getArchive(record.id, record.version);
      if (!archive) throw new Error(`The archive of ${record.id}@${record.version} is missing`);
      await writeUnpackedBundle(unpackExtensionArchive(archive, Number.MAX_SAFE_INTEGER), root);
    }
    const { manifest, extensions, trust } = await readBundleAt(root);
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
      trust,
      stored: record,
    };
    bundles.set(dirName, bundle);
    rejected.delete(key);
    console.log(`🧩 Extension ${manifest.id}@${manifest.version} loaded from the store`);
    return bundle;
  } catch (err) {
    rejected.set(key, {
      source: "store",
      dirName,
      manifest: record.manifest,
      stored: record,
      ...rejectionOf(err),
    });
    throw err;
  }
}

/** 止めた版を読み込まない（読み込み済みなら登録から外す） */
function revokeLoaded(record: StoredExtension, revocation: RevokedVersion): void {
  const loaded = findStored(record.id, record.version);
  if (loaded) {
    unregisterExtensions(loaded.extensions);
    bundles.delete(loaded.dirName);
    for (const listener of unloadListeners) listener(loaded.extensions);
    console.warn(`⛔ Extension ${record.id}@${record.version} was revoked and unloaded`);
  }
  rejected.set(storeKey(record.id, record.version), {
    source: "store",
    dirName: storeDirName(record),
    manifest: record.manifest,
    stored: record,
    code: "REVOKED",
    message: revocation.reason
      ? `Revoked by ${revocation.by}: ${revocation.reason}`
      : `Revoked by ${revocation.by}`,
    revoked: revocation,
  });
}

/** 拡張機能ごとの状態（有効・現行の版）を、読み込み済みの版とレジストリの現行に反映する */
function applyState(id: string, state: ExtensionState | null | undefined): void {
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

/** ストアの 1 つの版を、状態（止めたか）に合わせる。読み込めなかったものはログを出して飛ばす */
async function syncRecord(record: StoredExtension, state: ExtensionState | undefined) {
  const revocation = revocationOf(state, record.version);
  if (revocation) {
    revokeLoaded(record, revocation);
    return;
  }
  if (findStored(record.id, record.version)) return;
  const known = rejected.get(storeKey(record.id, record.version));
  // 署名・読み込みで断ったものは、アーカイブが変わる（署名を付け直す）まで試し直さない
  // （知らないゲームの部屋が来るたびに読み込み直さないように）
  if (known && known.code !== "REVOKED" && known.stored?.sha256 === record.sha256) return;
  try {
    await loadStored(record);
  } catch (err) {
    console.error(`[extensions] ${record.id}@${record.version}: not loaded:`, err);
  }
}

/**
 * ストアに追いつく: まだ読み込んでいない版を読み込み、止めた版を外し、有効・無効と現行の版を反映する。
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
    const byId = new Map(states.map((s) => [s.id, s]));
    for (const record of records) await syncRecord(record, byId.get(record.id));
    for (const id of new Set(records.map((r) => r.id))) applyState(id, byId.get(id));
  });
}

/**
 * 起動時: EXTENSIONS_DIR のバンドルとストアのバンドルを読み込んで登録する。何度呼んでも 1 回だけ
 */
export function loadInstalledBundles(dir: string = EXTENSIONS_DIR): Promise<InstalledBundle[]> {
  loading ??= (async () => {
    const loaded = await loadBundlesFromDir(dir, registerExtensions, {
      onRejected: ({ dirName, manifest, error }) =>
        rejected.set(rejectedKey("dir", dirName), {
          source: "dir",
          dirName,
          manifest,
          ...rejectionOf(error),
        }),
    });
    for (const bundle of loaded) {
      bundles.set(bundle.dirName, { ...bundle, source: "dir", enabled: true, active: true });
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

/** 読み込まなかったバンドル（署名が信頼できない・止めた・壊れている） */
export function listRejectedBundles(): readonly RejectedBundle[] {
  return [...rejected.values()];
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
  /**
   * 既にインストールしてあった版に署名を付けた（manifest がちょうど同じで署名だけが違うアーカイブを受け取った）。
   * 適合性テストはしていない（中身はインストール済みのものと同じ）
   */
  signatureAdded?: boolean;
}

/** 署名を確かめる（信頼しなければ ExtensionInstallError） */
async function assertTrusted(unpacked: UnpackedBundle): Promise<BundleTrust> {
  try {
    return await checkBundleTrust(
      unpacked.manifestBytes,
      parseSignatureFile(unpacked.signatureBytes),
      await trustPolicyFromEnv(),
    );
  } catch (err) {
    if (err instanceof BundleTrustError) {
      throw new ExtensionInstallError(err.code, 422, err.message, { keyId: err.keyId });
    }
    throw err;
  }
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.byteLength === b.byteLength && a.every((v, i) => v === b[i]);

/**
 * 同じ版がストアにあるとき: manifest がちょうど同じで、インストール済みの方が信頼された署名で読み込めていなければ、
 * 署名を付けたアーカイブに置き換える（署名の無いまま入れた版に、後から署名を付ける）。それ以外は ALREADY_INSTALLED
 */
async function addSignature(
  unpacked: UnpackedBundle,
  archive: Uint8Array,
  existing: StoredExtension,
): Promise<InstallResult> {
  const { manifest } = unpacked;
  const alreadyInstalled = () =>
    new ExtensionInstallError(
      "ALREADY_INSTALLED",
      409,
      `${manifest.id}@${manifest.version} is already installed`,
    );
  const loaded = findStored(manifest.id, manifest.version);
  if (loaded?.trust.status === "trusted") throw alreadyInstalled();
  const storedArchive = await extensionRepo.getArchive(manifest.id, manifest.version);
  if (!storedArchive) throw alreadyInstalled();
  const stored = unpackExtensionArchive(storedArchive, Number.MAX_SAFE_INTEGER);
  if (!sameBytes(stored.manifestBytes, unpacked.manifestBytes)) throw alreadyInstalled();

  const record: StoredExtension = { ...existing, sha256: unpacked.sha256 };
  await extensionRepo.replaceArchive(manifest.id, manifest.version, archive, unpacked.sha256);
  if (loaded) {
    // 署名なしで（EXTENSION_ALLOW_UNSIGNED で）読み込んでいたもの: 読み込み直す（部屋のキャッシュは新しい定義で復元させる）
    unregisterExtensions(loaded.extensions);
    bundles.delete(loaded.dirName);
    for (const listener of unloadListeners) listener(loaded.extensions);
  }
  await writeUnpackedBundle(unpacked, join(EXTENSIONS_CACHE_DIR, storeDirName(record)));
  rejected.delete(storeKey(manifest.id, manifest.version));
  const state = await extensionRepo.getState(manifest.id);
  const revocation = revocationOf(state, manifest.version);
  if (revocation) {
    revokeLoaded(record, revocation);
    throw new ExtensionInstallError(
      "REVOKED",
      409,
      `The signature was added, but ${manifest.id}@${manifest.version} is revoked`,
    );
  }
  const bundle = await loadStored(record);
  applyState(manifest.id, state);
  publishClusterEvent("uge:extensions-changed", { id: manifest.id });
  console.log(`🔏 Extension ${manifest.id}@${manifest.version}: signature added`);
  return { bundle, reports: [], signatureAdded: true };
}

/** インストールの前に弾けるものを弾く（古い版、他の拡張機能と重なる type、SDK の互換）。同じ版があればそれを返す */
async function precheck(unpacked: UnpackedBundle): Promise<StoredExtension | undefined> {
  const { manifest } = unpacked;
  const stored = (await extensionRepo.listVersions()).filter((r) => r.id === manifest.id);
  const same = stored.find((r) => r.version === manifest.version);
  if (same) return same;
  if (versionsOf(manifest.id).some((b) => b.manifest.version === manifest.version)) {
    throw new ExtensionInstallError(
      "ALREADY_INSTALLED",
      409,
      `${manifest.id}@${manifest.version} is already installed`,
    );
  }
  const known = [
    ...stored.map((r) => r.version),
    ...versionsOf(manifest.id).map((b) => b.manifest.version),
  ];
  const newest = known.sort(compareRulesVersions).at(-1);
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
  return undefined;
}

/**
 * .ugex をインストールする（同じ拡張機能の新しい版なら更新）:
 * 検査 → 署名の確認 → 展開 → 適合性テスト（Worker・制限時間つき）→ 読み込み → ストアに保存 → 登録して現行にする →
 * 他のインスタンスに通知。同じ版で署名だけが違うものは署名を付ける（addSignature）。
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
    await assertTrusted(unpacked);
    const existing = await precheck(unpacked);
    if (existing) return addSignature(unpacked, archive, existing);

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
    const { manifest, extensions, trust } = await readBundleAt(root);
    if (!(await extensionRepo.createVersion(record, archive))) {
      throw new ExtensionInstallError(
        "ALREADY_INSTALLED",
        409,
        `${manifest.id}@${manifest.version} is already installed`,
      );
    }
    const previous = await extensionRepo.getState(manifest.id);
    const state: ExtensionState = {
      ...(previous ?? {}),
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
      trust,
      stored: record,
    };
    bundles.set(dirName, bundle);
    rejected.delete(storeKey(manifest.id, manifest.version));
    applyState(manifest.id, state);
    publishClusterEvent("uge:extensions-changed", { id: manifest.id });
    const verb = previous ? `upgraded to ${manifest.version}` : "installed";
    const signer = trust.status === "trusted" ? `signed by ${trust.keyName}` : "unsigned";
    console.log(
      `🧩 Extension ${manifest.id}@${manifest.version} ${verb} by ${installedBy} (${signer})`,
    );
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

export interface RevokeResult {
  /** その版が今どうなったか（止めた / 読み込んだ / 止めるのをやめたが読み込めなかった） */
  status: "revoked" | "loaded" | "rejected";
  rejected?: RejectedBundle;
  bundle?: InstalledBundle;
}

/**
 * ストアの版を止める（revoked: true）・止めるのをやめる（false）。止めると読み込まず、読み込み済みなら登録から外す。
 * やめると、署名を確かめて読み込む。その版がストアに無ければ null
 */
export async function setVersionRevoked(
  id: string,
  version: string,
  revoked: boolean,
  by: string,
  reason?: string,
): Promise<RevokeResult | null> {
  await loadInstalledBundles();
  const result = await serialized(async (): Promise<RevokeResult | null> => {
    const record = (await extensionRepo.listVersions()).find(
      (r) => r.id === id && r.version === version,
    );
    if (!record) return null;
    const current = (await extensionRepo.getState(id)) ?? {
      id,
      enabled: true,
      activeVersion: version,
      updatedAt: new Date().toISOString(),
    };
    const others = (current.revoked ?? []).filter((r) => r.version !== version);
    const revocation: RevokedVersion | undefined = revoked
      ? { version, by, at: new Date().toISOString(), ...(reason ? { reason } : {}) }
      : undefined;
    const next: ExtensionState = {
      ...current,
      revoked: revocation ? [...others, revocation] : others,
      updatedAt: new Date().toISOString(),
    };
    await extensionRepo.putState(next);
    if (revocation) {
      revokeLoaded(record, revocation);
      applyState(id, next);
      return { status: "revoked", rejected: rejected.get(storeKey(id, version)) };
    }
    rejected.delete(storeKey(id, version));
    try {
      const bundle = await loadStored(record);
      applyState(id, next);
      return { status: "loaded", bundle };
    } catch (err) {
      console.error(`[extensions] ${id}@${version}: not loaded after un-revoking:`, err);
      return { status: "rejected", rejected: rejected.get(storeKey(id, version)) };
    }
  });
  if (result) publishClusterEvent("uge:extensions-changed", { id });
  return result;
}
