// apps/backend/extensions/types.ts
import type { ExtensionManifest } from "@engine/sdk/extension/bundle";

/** 管理画面からインストールした拡張機能の 1 つの版（アーカイブ本体は別に持つ。一度保存したら変えない） */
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
  /** ISO 8601 */
  updatedAt: string;
}

/** インストールした拡張機能の保存先。全インスタンスが共有し、各インスタンスはここから展開して読み込む */
export interface IExtensionRepository {
  /** 全拡張機能の全版 */
  listVersions(): Promise<StoredExtension[]>;
  getArchive(id: string, version: string): Promise<Uint8Array | null>;
  /** 新しい版を保存する。同じ id・同じ版が既にあれば false（保存しない） */
  createVersion(record: StoredExtension, archive: Uint8Array): Promise<boolean>;
  listStates(): Promise<ExtensionState[]>;
  getState(id: string): Promise<ExtensionState | null>;
  /** 状態を丸ごと書く（無ければ作る） */
  putState(state: ExtensionState): Promise<void>;
}
