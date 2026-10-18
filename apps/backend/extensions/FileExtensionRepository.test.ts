import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileExtensionRepository } from "@engine/backend/extensions/FileExtensionRepository";
import type { StoredExtension } from "@engine/backend/extensions/types";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

const record = (version: string, sha256 = SHA_A): StoredExtension => ({
  id: "@example/ext-nim",
  version,
  manifest: { id: "@example/ext-nim", version } as StoredExtension["manifest"],
  sha256,
  installedBy: "host",
  installedAt: "2026-10-18T00:00:00.000Z",
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "uge-ext-store-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("FileExtensionRepository（オフラインモードで拡張機能を残す）", () => {
  test("保存した版・アーカイブ・状態は、作り直したストア（再起動）からも読める", async () => {
    const first = new FileExtensionRepository(dir);
    expect(await first.createVersion(record("1.0.0"), new Uint8Array([1, 2, 3]))).toBe(true);
    // 同じ id・同じ版は保存しない
    expect(await first.createVersion(record("1.0.0"), new Uint8Array([9]))).toBe(false);
    await first.putState({
      id: "@example/ext-nim",
      enabled: true,
      activeVersion: "1.0.0",
      updatedAt: "2026-10-18T00:00:00.000Z",
    });

    const restarted = new FileExtensionRepository(dir);
    expect((await restarted.listVersions()).map((v) => v.version)).toEqual(["1.0.0"]);
    expect(await restarted.getArchive("@example/ext-nim", "1.0.0")).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(await restarted.getArchive("@example/ext-nim", "9.9.9")).toBeNull();
    expect(await restarted.getState("@example/ext-nim")).toMatchObject({ activeVersion: "1.0.0" });
    expect(await restarted.getState("unknown")).toBeNull();
  });

  test("アーカイブの置き換え（署名を後から付けた）で古いアーカイブを消し、状態は上書きする", async () => {
    const repo = new FileExtensionRepository(dir);
    await repo.createVersion(record("1.0.0"), new Uint8Array([1]));
    expect(await repo.replaceArchive("@example/ext-nim", "1.0.0", new Uint8Array([2]), SHA_B)).toBe(
      true,
    );
    expect(await repo.replaceArchive("@example/ext-nim", "2.0.0", new Uint8Array([2]), SHA_B)).toBe(
      false,
    );
    expect(await repo.getArchive("@example/ext-nim", "1.0.0")).toEqual(new Uint8Array([2]));
    expect(readdirSync(join(dir, "archives"))).toEqual([`${SHA_B}.ugex`]);

    const state = { id: "x", enabled: true, activeVersion: "1.0.0", updatedAt: "t" };
    await repo.putState(state);
    await repo.putState({ ...state, enabled: false });
    expect(await repo.listStates()).toEqual([{ ...state, enabled: false }]);
  });

  test("同時に書いても失われない（1 本ずつ書く）", async () => {
    const repo = new FileExtensionRepository(dir);
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        repo.createVersion(record(`1.0.${i}`), new Uint8Array([i])),
      ),
    );
    expect((await new FileExtensionRepository(dir).listVersions()).length).toBe(10);
  });

  test("パスに使えない sha256 は書かない", async () => {
    const repo = new FileExtensionRepository(dir);
    await expect(
      repo.createVersion(record("1.0.0", "../evil"), new Uint8Array([1])),
    ).rejects.toThrow(/invalid sha256/);
    writeFileSync(join(dir, "index.json"), JSON.stringify({ versions: [], states: [] }));
    expect(await repo.listVersions()).toEqual([]);
  });
});
