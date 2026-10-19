// apps/backend/extensions/MongoExtensionRepository.ts
import { Binary, MongoClient, MongoServerError, type Db } from "mongodb";
import type { ExtensionManifest } from "@engine/sdk/extension/bundle";
import type {
  ExtensionSource,
  ExtensionState,
  IExtensionRepository,
  RevokedVersion,
  StoredExtension,
} from "@engine/backend/extensions/types";

/** MongoDB の重複キーエラー */
const DUPLICATE_KEY_ERROR = 11000;

/**
 * `extensions` コレクション: 拡張機能の版ごとに 1 件（`_id` = "<id>@<version>"）。アーカイブは Binary で同じドキュメントに持つ
 * （EXTENSION_MAX_BYTES で 1 ドキュメントの上限 16MB に収まるようにしてある）。
 * 版を持てるようになる前（#129）のドキュメントは `_id` = id で `id` 項目が無く、`enabled` を持つ。読むときに吸収する
 */
type VersionDocument = {
  _id: string;
  id?: string;
  version: string;
  manifest: ExtensionManifest;
  sha256: string;
  installedBy: string;
  installedAt: Date;
  archive: Binary;
  /** 古い形式のドキュメントだけが持つ */
  enabled?: boolean;
};

/** `extension_states` コレクション: 拡張機能ごとの状態（`_id` = id） */
type StateDocument = {
  _id: string;
  enabled: boolean;
  activeVersion: string;
  updatedAt: Date;
  revoked?: RevokedVersion[];
};

/** `extension_sources` コレクション: 管理画面で足したリポジトリ（`_id` = カタログの URL） */
type SourceDocument = {
  _id: string;
  name?: string;
  token?: string;
  addedBy: string;
  addedAt: Date;
};

const idOf = (doc: Pick<VersionDocument, "_id" | "id">) => doc.id ?? doc._id;

const toRecord = (doc: Omit<VersionDocument, "archive">): StoredExtension => ({
  id: idOf(doc),
  version: doc.version,
  manifest: doc.manifest,
  sha256: doc.sha256,
  installedBy: doc.installedBy,
  installedAt: doc.installedAt.toISOString(),
});

const toState = (doc: StateDocument): ExtensionState => ({
  id: doc._id,
  enabled: doc.enabled,
  activeVersion: doc.activeVersion,
  updatedAt: doc.updatedAt.toISOString(),
  ...(doc.revoked?.length ? { revoked: doc.revoked } : {}),
});

/** 一覧ではアーカイブ本体を読まない */
const WITHOUT_ARCHIVE = { projection: { archive: 0 } } as const;

/** MongoDB（`game_platform.extensions` / `extension_states`）にインストールした拡張機能を保存する実装 */
export class MongoExtensionRepository implements IExtensionRepository {
  private readonly client: MongoClient;
  private readonly db: Db;

  constructor(mongoUrl: string) {
    this.client = new MongoClient(mongoUrl);
    this.db = this.client.db("game_platform");
  }

  private get versions() {
    return this.db.collection<VersionDocument>("extensions");
  }

  private get states() {
    return this.db.collection<StateDocument>("extension_states");
  }

  private get sources() {
    return this.db.collection<SourceDocument>("extension_sources");
  }

  async listVersions(): Promise<StoredExtension[]> {
    const docs = await this.versions.find({}, WITHOUT_ARCHIVE).sort({ installedAt: 1 }).toArray();
    return docs.map(toRecord);
  }

  async getArchive(id: string, version: string): Promise<Uint8Array | null> {
    const doc = await this.versions.findOne(
      { $or: [{ _id: `${id}@${version}` }, { _id: id, version }] },
      { projection: { archive: 1 } },
    );
    return doc ? new Uint8Array(doc.archive.buffer) : null;
  }

  async createVersion(record: StoredExtension, archive: Uint8Array): Promise<boolean> {
    // 古い形式（_id = id）で同じ版が入っていたら重複
    if (await this.versions.findOne({ _id: record.id, version: record.version }, WITHOUT_ARCHIVE)) {
      return false;
    }
    try {
      await this.versions.insertOne({
        _id: `${record.id}@${record.version}`,
        id: record.id,
        version: record.version,
        manifest: record.manifest,
        sha256: record.sha256,
        installedBy: record.installedBy,
        installedAt: new Date(record.installedAt),
        archive: new Binary(archive),
      });
      return true;
    } catch (err) {
      if (err instanceof MongoServerError && err.code === DUPLICATE_KEY_ERROR) return false;
      throw err;
    }
  }

  async replaceArchive(
    id: string,
    version: string,
    archive: Uint8Array,
    sha256: string,
  ): Promise<boolean> {
    const result = await this.versions.updateOne(
      { $or: [{ _id: `${id}@${version}` }, { _id: id, version }] },
      { $set: { archive: new Binary(archive), sha256 } },
    );
    return result.matchedCount > 0;
  }

  async listStates(): Promise<ExtensionState[]> {
    const states = new Map((await this.states.find({}).toArray()).map((d) => [d._id, toState(d)]));
    // 古い形式のドキュメントしか無い拡張機能は、その enabled と版から状態を作る
    const legacy = await this.versions.find({ id: { $exists: false } }, WITHOUT_ARCHIVE).toArray();
    for (const doc of legacy) {
      if (states.has(doc._id)) continue;
      states.set(doc._id, {
        id: doc._id,
        enabled: doc.enabled ?? true,
        activeVersion: doc.version,
        updatedAt: doc.installedAt.toISOString(),
      });
    }
    return [...states.values()];
  }

  async getState(id: string): Promise<ExtensionState | null> {
    return (await this.listStates()).find((s) => s.id === id) ?? null;
  }

  async putState(state: ExtensionState): Promise<void> {
    await this.states.replaceOne(
      { _id: state.id },
      {
        enabled: state.enabled,
        activeVersion: state.activeVersion,
        updatedAt: new Date(state.updatedAt),
        ...(state.revoked?.length ? { revoked: state.revoked } : {}),
      },
      { upsert: true },
    );
  }

  async listSources(): Promise<ExtensionSource[]> {
    const docs = await this.sources.find({}).sort({ addedAt: 1 }).toArray();
    return docs.map((d) => ({
      url: d._id,
      ...(d.name ? { name: d.name } : {}),
      ...(d.token ? { token: d.token } : {}),
      addedBy: d.addedBy,
      addedAt: d.addedAt.toISOString(),
    }));
  }

  async putSource(source: ExtensionSource): Promise<void> {
    await this.sources.replaceOne(
      { _id: source.url },
      {
        ...(source.name ? { name: source.name } : {}),
        ...(source.token ? { token: source.token } : {}),
        addedBy: source.addedBy,
        addedAt: new Date(source.addedAt),
      },
      { upsert: true },
    );
  }

  async deleteSource(url: string): Promise<boolean> {
    return (await this.sources.deleteOne({ _id: url })).deletedCount > 0;
  }
}
