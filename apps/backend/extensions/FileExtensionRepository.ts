// apps/backend/extensions/FileExtensionRepository.ts
//
// インストールした拡張機能をディスクに残すストア（EXTENSIONS_STORE_DIR）。デスクトップ版のオフラインモードは
// Redis / MongoDB を使わず（IN_MEMORY_STORE）1 プロセスで動くので、管理画面から入れた拡張機能が再起動で消えないように
// これを使う。1 プロセスだけが使う前提（複数のインスタンスで共有しない）。
//
//   <dir>/index.json                  版の一覧（StoredExtension）と拡張機能ごとの状態（ExtensionState）・
//                                     管理画面で足したリポジトリ（ExtensionSource）
//   <dir>/archives/<sha256>.ugex      アーカイブ（中身の SHA-256 の名前。同じ中身は 1 つ）
//
// 書き込みは一時ファイルに書いてから置き換える（途中で落ちても index.json が壊れないように）。
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  ExtensionSource,
  ExtensionState,
  IExtensionRepository,
  StoredExtension,
} from "@engine/backend/extensions/types";

interface IndexFile {
  versions: StoredExtension[];
  states: ExtensionState[];
  sources: ExtensionSource[];
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

export class FileExtensionRepository implements IExtensionRepository {
  private readonly dir: string;
  /** 読み書きを 1 本ずつに並べる（同じプロセスの中で index.json を同時に書き換えないように） */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dir: string) {
    this.dir = dir;
  }

  private get indexFile() {
    return join(this.dir, "index.json");
  }

  private archiveFile(sha256: string) {
    // sha256 はこのストアが計算したもの（archive.ts の sha256Hex）だが、念のためパスに使える形かを確かめる
    if (!SHA256_HEX.test(sha256)) throw new Error(`[extensions] invalid sha256: ${sha256}`);
    return join(this.dir, "archives", `${sha256}.ugex`);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async readIndex(): Promise<IndexFile> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.indexFile, "utf8"));
      const index = raw as Partial<IndexFile>;
      return {
        versions: Array.isArray(index.versions) ? index.versions : [],
        states: Array.isArray(index.states) ? index.states : [],
        sources: Array.isArray(index.sources) ? index.sources : [],
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return { versions: [], states: [], sources: [] };
      }
      throw err;
    }
  }

  private async writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, file);
  }

  private async writeIndex(index: IndexFile): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await this.writeAtomic(this.indexFile, JSON.stringify(index, null, 2));
  }

  private async writeArchive(sha256: string, archive: Uint8Array): Promise<void> {
    await mkdir(join(this.dir, "archives"), { recursive: true });
    await this.writeAtomic(this.archiveFile(sha256), archive);
  }

  listVersions(): Promise<StoredExtension[]> {
    return this.serial(async () => (await this.readIndex()).versions);
  }

  getArchive(id: string, version: string): Promise<Uint8Array | null> {
    return this.serial(async () => {
      const record = (await this.readIndex()).versions.find(
        (v) => v.id === id && v.version === version,
      );
      if (!record) return null;
      try {
        return new Uint8Array(await readFile(this.archiveFile(record.sha256)));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    });
  }

  createVersion(record: StoredExtension, archive: Uint8Array): Promise<boolean> {
    return this.serial(async () => {
      const index = await this.readIndex();
      if (index.versions.some((v) => v.id === record.id && v.version === record.version)) {
        return false;
      }
      // アーカイブを先に書く（index.json に載ったのにアーカイブが無い、を作らない）
      await this.writeArchive(record.sha256, archive);
      index.versions.push(structuredClone(record));
      await this.writeIndex(index);
      return true;
    });
  }

  replaceArchive(
    id: string,
    version: string,
    archive: Uint8Array,
    sha256: string,
  ): Promise<boolean> {
    return this.serial(async () => {
      const index = await this.readIndex();
      const record = index.versions.find((v) => v.id === id && v.version === version);
      if (!record) return false;
      const previous = record.sha256;
      await this.writeArchive(sha256, archive);
      record.sha256 = sha256;
      await this.writeIndex(index);
      // 前のアーカイブを他の版が使っていなければ消す
      if (previous !== sha256 && !index.versions.some((v) => v.sha256 === previous)) {
        await rm(this.archiveFile(previous), { force: true });
      }
      return true;
    });
  }

  listStates(): Promise<ExtensionState[]> {
    return this.serial(async () => (await this.readIndex()).states);
  }

  getState(id: string): Promise<ExtensionState | null> {
    return this.serial(
      async () => (await this.readIndex()).states.find((s) => s.id === id) ?? null,
    );
  }

  putState(state: ExtensionState): Promise<void> {
    return this.serial(async () => {
      const index = await this.readIndex();
      index.states = [...index.states.filter((s) => s.id !== state.id), structuredClone(state)];
      await this.writeIndex(index);
    });
  }

  listSources(): Promise<ExtensionSource[]> {
    return this.serial(async () => (await this.readIndex()).sources);
  }

  putSource(source: ExtensionSource): Promise<void> {
    return this.serial(async () => {
      const index = await this.readIndex();
      const at = index.sources.findIndex((s) => s.url === source.url);
      if (at >= 0) index.sources[at] = structuredClone(source);
      else index.sources.push(structuredClone(source));
      await this.writeIndex(index);
    });
  }

  deleteSource(url: string): Promise<boolean> {
    return this.serial(async () => {
      const index = await this.readIndex();
      const rest = index.sources.filter((s) => s.url !== url);
      if (rest.length === index.sources.length) return false;
      index.sources = rest;
      await this.writeIndex(index);
      return true;
    });
  }
}
