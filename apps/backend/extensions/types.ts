// apps/backend/extensions/types.ts
import type { ExtensionManifest } from "@engine/sdk/extension/bundle";

/**
 * 管理画面からインストールした拡張機能の 1 つの版（アーカイブ本体は別に持つ）。中身は変えない
 * （署名を後から付けたときだけ、manifest がちょうど同じアーカイブに置き換える。sha256 が変わる）
 */
export interface StoredExtension {
  /** manifest.id */
  id: string;
  /** manifest.version（拡張機能のバージョン。id と組で一意） */
  version: string;
  manifest: ExtensionManifest;
  /** アーカイブ（.ugex）全体の SHA-256 */
  sha256: string;
  installedBy: string;
  /** ISO 8601 */
  installedAt: string;
}

/** 拡張機能ごと（id ごと）の状態 */
export interface ExtensionState {
  id: string;
  /** false なら一覧に出さず、新しい部屋を作らせない（既存の部屋は続けられる） */
  enabled: boolean;
  /** 現行の版（新しい部屋に使う）。他の版は作成済みの部屋・リプレイのために読み込んだままにする */
  activeVersion: string;
  /** 止めた版（読み込まない。管理画面で「この版を止める」）。止めるのをやめると読み込む */
  revoked?: RevokedVersion[];
  /** ISO 8601 */
  updatedAt: string;
}

/** 止めた版 */
export interface RevokedVersion {
  version: string;
  /** 止めた理由（管理画面に出す） */
  reason?: string;
  /** 止めた管理者 */
  by: string;
  /** ISO 8601 */
  at: string;
}

/**
 * 管理画面で足した拡張機能のリポジトリ（ストア）。カタログ（uge-repository.json）の URL ごとに 1 件。
 * 環境変数 EXTENSION_REPOSITORIES のものはここに入れない（画面から外せない）
 */
export interface ExtensionSource {
  /** カタログの URL（http / https） */
  url: string;
  /** 画面に出す名前（無ければカタログの name） */
  name?: string;
  /**
   * カタログ・.ugex を取りに行くときの Authorization: Bearer（非公開のリポジトリ用。任意）。
   * カタログと同じオリジンにだけ付ける。API では返さない
   */
  token?: string;
  addedBy: string;
  /** ISO 8601 */
  addedAt: string;
}

/** インストールした拡張機能の保存先。全インスタンスが共有し、各インスタンスはここから展開して読み込む */
export interface IExtensionRepository {
  /** 全拡張機能の全版 */
  listVersions(): Promise<StoredExtension[]>;
  getArchive(id: string, version: string): Promise<Uint8Array | null>;
  /** 新しい版を保存する。同じ id・同じ版が既にあれば false（保存しない） */
  createVersion(record: StoredExtension, archive: Uint8Array): Promise<boolean>;
  /** 版のアーカイブを置き換える（署名を後から付けたとき。manifest は同じ）。その版が無ければ false */
  replaceArchive(
    id: string,
    version: string,
    archive: Uint8Array,
    sha256: string,
  ): Promise<boolean>;
  listStates(): Promise<ExtensionState[]>;
  getState(id: string): Promise<ExtensionState | null>;
  /** 状態を丸ごと書く（無ければ作る） */
  putState(state: ExtensionState): Promise<void>;
  /** 管理画面で足したリポジトリ（足した順） */
  listSources(): Promise<ExtensionSource[]>;
  /** リポジトリを足す・書き換える（url で一意） */
  putSource(source: ExtensionSource): Promise<void>;
  /** リポジトリを外す。無ければ false */
  deleteSource(url: string): Promise<boolean>;
}
