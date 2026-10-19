// apps/backend/extensions/InMemoryExtensionRepository.ts
// IN_MEMORY_STORE / テスト用。MongoExtensionRepository と同じ契約（id・版の一意性）で振る舞う
import type {
  ExtensionSource,
  ExtensionState,
  IExtensionRepository,
  StoredExtension,
} from "@engine/backend/extensions/types";

const key = (id: string, version: string) => `${id}@${version}`;

export class InMemoryExtensionRepository implements IExtensionRepository {
  private readonly versions = new Map<string, { record: StoredExtension; archive: Uint8Array }>();
  private readonly states = new Map<string, ExtensionState>();
  private readonly sources = new Map<string, ExtensionSource>();

  async listVersions(): Promise<StoredExtension[]> {
    return [...this.versions.values()].map(({ record }) => structuredClone(record));
  }

  async getArchive(id: string, version: string): Promise<Uint8Array | null> {
    return this.versions.get(key(id, version))?.archive.slice() ?? null;
  }

  async createVersion(record: StoredExtension, archive: Uint8Array): Promise<boolean> {
    const k = key(record.id, record.version);
    if (this.versions.has(k)) return false;
    this.versions.set(k, { record: structuredClone(record), archive: archive.slice() });
    return true;
  }

  async replaceArchive(
    id: string,
    version: string,
    archive: Uint8Array,
    sha256: string,
  ): Promise<boolean> {
    const entry = this.versions.get(key(id, version));
    if (!entry) return false;
    entry.record = { ...entry.record, sha256 };
    entry.archive = archive.slice();
    return true;
  }

  async listStates(): Promise<ExtensionState[]> {
    return [...this.states.values()].map((s) => structuredClone(s));
  }

  async getState(id: string): Promise<ExtensionState | null> {
    const state = this.states.get(id);
    return state ? structuredClone(state) : null;
  }

  async putState(state: ExtensionState): Promise<void> {
    this.states.set(state.id, structuredClone(state));
  }

  async listSources(): Promise<ExtensionSource[]> {
    return [...this.sources.values()].map((s) => structuredClone(s));
  }

  async putSource(source: ExtensionSource): Promise<void> {
    this.sources.set(source.url, structuredClone(source));
  }

  async deleteSource(url: string): Promise<boolean> {
    return this.sources.delete(url);
  }

  /** テスト用: すべて消す */
  clear(): void {
    this.versions.clear();
    this.states.clear();
    this.sources.clear();
  }
}
