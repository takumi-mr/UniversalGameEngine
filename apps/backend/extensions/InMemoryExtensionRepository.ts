// apps/backend/extensions/InMemoryExtensionRepository.ts
// RL_MODE / テスト用。MongoExtensionRepository と同じ契約（id の一意性）で振る舞う
import type { IExtensionRepository, StoredExtension } from "@engine/backend/extensions/types";

export class InMemoryExtensionRepository implements IExtensionRepository {
  private readonly records = new Map<string, { record: StoredExtension; archive: Uint8Array }>();

  async list(): Promise<StoredExtension[]> {
    return [...this.records.values()].map(({ record }) => structuredClone(record));
  }

  async get(id: string): Promise<StoredExtension | null> {
    const found = this.records.get(id);
    return found ? structuredClone(found.record) : null;
  }

  async getArchive(id: string): Promise<Uint8Array | null> {
    const found = this.records.get(id);
    return found ? found.archive.slice() : null;
  }

  async create(record: StoredExtension, archive: Uint8Array): Promise<boolean> {
    if (this.records.has(record.id)) return false;
    this.records.set(record.id, { record: structuredClone(record), archive: archive.slice() });
    return true;
  }

  async setEnabled(id: string, enabled: boolean): Promise<StoredExtension | null> {
    const found = this.records.get(id);
    if (!found) return null;
    found.record = { ...found.record, enabled, updatedAt: new Date().toISOString() };
    return structuredClone(found.record);
  }

  /** テスト用: すべて消す */
  clear(): void {
    this.records.clear();
  }
}
