// apps/backend/extensions/MongoExtensionRepository.ts
import { Binary, MongoClient, MongoServerError, type Db } from "mongodb";
import type { ExtensionManifest } from "@engine/sdk/extension/bundle";
import type { IExtensionRepository, StoredExtension } from "@engine/backend/extensions/types";

/** MongoDB の重複キーエラー */
const DUPLICATE_KEY_ERROR = 11000;

/**
 * `extensions` コレクションのドキュメント（`_id` = manifest.id）。アーカイブは Binary で同じドキュメントに持つ
 * （EXTENSION_MAX_BYTES で 1 ドキュメントの上限 16MB に収まるようにしてある）
 */
type ExtensionDocument = {
  _id: string;
  version: string;
  manifest: ExtensionManifest;
  sha256: string;
  enabled: boolean;
  installedBy: string;
  installedAt: Date;
  updatedAt: Date;
  archive: Binary;
};

const toRecord = (doc: Omit<ExtensionDocument, "archive">): StoredExtension => ({
  id: doc._id,
  version: doc.version,
  manifest: doc.manifest,
  sha256: doc.sha256,
  enabled: doc.enabled,
  installedBy: doc.installedBy,
  installedAt: doc.installedAt.toISOString(),
  updatedAt: doc.updatedAt.toISOString(),
});

/** 一覧・取得ではアーカイブ本体を読まない */
const WITHOUT_ARCHIVE = { projection: { archive: 0 } } as const;

/** MongoDB（`game_platform.extensions`）にインストールした拡張機能を保存する実装 */
export class MongoExtensionRepository implements IExtensionRepository {
  private readonly client: MongoClient;
  private readonly db: Db;

  constructor(mongoUrl: string) {
    this.client = new MongoClient(mongoUrl);
    this.db = this.client.db("game_platform");
  }

  private get collection() {
    return this.db.collection<ExtensionDocument>("extensions");
  }

  async list(): Promise<StoredExtension[]> {
    const docs = await this.collection.find({}, WITHOUT_ARCHIVE).sort({ installedAt: 1 }).toArray();
    return docs.map(toRecord);
  }

  async get(id: string): Promise<StoredExtension | null> {
    const doc = await this.collection.findOne({ _id: id }, WITHOUT_ARCHIVE);
    return doc ? toRecord(doc) : null;
  }

  async getArchive(id: string): Promise<Uint8Array | null> {
    const doc = await this.collection.findOne({ _id: id }, { projection: { archive: 1 } });
    return doc ? new Uint8Array(doc.archive.buffer) : null;
  }

  async create(record: StoredExtension, archive: Uint8Array): Promise<boolean> {
    try {
      await this.collection.insertOne({
        _id: record.id,
        version: record.version,
        manifest: record.manifest,
        sha256: record.sha256,
        enabled: record.enabled,
        installedBy: record.installedBy,
        installedAt: new Date(record.installedAt),
        updatedAt: new Date(record.updatedAt),
        archive: new Binary(archive),
      });
      return true;
    } catch (err) {
      if (err instanceof MongoServerError && err.code === DUPLICATE_KEY_ERROR) return false;
      throw err;
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<StoredExtension | null> {
    const doc = await this.collection.findOneAndUpdate(
      { _id: id },
      { $set: { enabled, updatedAt: new Date() } },
      { returnDocument: "after", ...WITHOUT_ARCHIVE },
    );
    return doc ? toRecord(doc) : null;
  }
}
