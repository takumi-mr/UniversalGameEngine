// 監査ログの保存先（インメモリ・ファイル）: 新しい順・絞り込み・続き（before）・保存期間
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileAuditRepository } from "@engine/backend/audit/FileAuditRepository";
import { InMemoryAuditRepository } from "@engine/backend/audit/InMemoryAuditRepository";
import type { AuditEvent, IAuditRepository } from "@engine/backend/audit/types";

const event = (n: number, patch: Partial<AuditEvent> = {}): AuditEvent => ({
  id: `e${n}`,
  at: new Date(Date.UTC(2026, 9, 1, 0, 0, n)).toISOString(),
  actor: n % 2 === 0 ? "Alice" : "bob",
  action: n % 3 === 0 ? "auth.login_failed" : "auth.login",
  outcome: n % 3 === 0 ? "failure" : "success",
  ...patch,
});

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const implementations: [string, () => Promise<IAuditRepository>][] = [
  ["InMemory", async () => new InMemoryAuditRepository()],
  [
    "File",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "uge-audit-"));
      dirs.push(dir);
      return new FileAuditRepository(dir, 365_000);
    },
  ],
];

describe.each(implementations)("%s audit repository", (_name, create) => {
  test("新しい順に返し、limit で切る", async () => {
    const repo = await create();
    for (let n = 1; n <= 5; n++) await repo.append(event(n));
    expect((await repo.list({ limit: 3 })).map((e) => e.id)).toEqual(["e5", "e4", "e3"]);
  });

  test("action・outcome・actor（大文字小文字を区別しない）・before で絞る", async () => {
    const repo = await create();
    for (let n = 1; n <= 6; n++) await repo.append(event(n));
    const ids = async (q: Parameters<IAuditRepository["list"]>[0]) =>
      (await repo.list(q)).map((e) => e.id);
    expect(await ids({ limit: 10, action: "auth.login_failed" })).toEqual(["e6", "e3"]);
    expect(await ids({ limit: 10, outcome: "success" })).toEqual(["e5", "e4", "e2", "e1"]);
    expect(await ids({ limit: 10, actor: "alice" })).toEqual(["e6", "e4", "e2"]);
    expect(await ids({ limit: 10, before: event(3).at })).toEqual(["e2", "e1"]);
  });
});

describe("FileAuditRepository", () => {
  test("月ごとのファイルに分け、壊れた行は飛ばし、保存期間より古い月を消す", async () => {
    const dir = await mkdtemp(join(tmpdir(), "uge-audit-"));
    dirs.push(dir);
    const repo = new FileAuditRepository(dir, 40);
    await repo.append(event(1, { id: "old", at: "2026-01-15T00:00:00.000Z" }));
    await writeFile(join(dir, "audit-2026-01.jsonl"), "{broken\n", { flag: "a" });
    await repo.append(event(2, { id: "aug", at: "2026-08-20T00:00:00.000Z" }));
    // 8 月に書いた時点で 1 月は 40 日より前なので消える
    expect((await readdir(dir)).sort()).toEqual(["audit-2026-08.jsonl"]);
    await repo.append(event(3, { id: "sep", at: "2026-09-02T00:00:00.000Z" }));
    // 8 月の終わりは 9/2 の 40 日前より後なので残る
    expect((await repo.list({ limit: 10 })).map((e) => e.id)).toEqual(["sep", "aug"]);
  });

  test("ディレクトリがまだ無ければ空", async () => {
    const repo = new FileAuditRepository(join(tmpdir(), `uge-audit-missing-${Date.now()}`), 30);
    expect(await repo.list({ limit: 10 })).toEqual([]);
  });
});
