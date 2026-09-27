// apps/backend/extensions/types.ts
import type { ExtensionManifest } from "@engine/sdk/extension/bundle";

/** 管理画面からインストールした拡張機能（アーカイブ本体は別に持つ） */
export interface StoredExtension {
  /** manifest.id（1 つの拡張機能につき 1 件。バージョンの共存は今後） */
  id: string;
  version: string;
  manifest: ExtensionManifest;
  /** アーカイブ（.ugex）全体の SHA-256 */
  sha256: string;
  /** false なら一覧に出さず、新しい部屋を作らせない（既存の部屋は続けられる） */
  enabled: boolean;
  installedBy: string;
  /** ISO 8601 */
  installedAt: string;
  updatedAt: string;
}

/** インストールした拡張機能の保存先。全インスタンスが共有し、各インスタンスはここから展開して読み込む */
export interface IExtensionRepository {
  list(): Promise<StoredExtension[]>;
  get(id: string): Promise<StoredExtension | null>;
  getArchive(id: string): Promise<Uint8Array | null>;
  /** 新しく保存する。同じ id が既にあれば false（保存しない） */
  create(record: StoredExtension, archive: Uint8Array): Promise<boolean>;
  /** 有効・無効を切り替える。無ければ null */
  setEnabled(id: string, enabled: boolean): Promise<StoredExtension | null>;
}
