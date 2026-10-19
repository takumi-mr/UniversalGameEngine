// apps/backend/audit/FileAuditRepository.ts
//
// 監査ログをディスクに残す（AUDIT_LOG_DIR）。デスクトップ版のオフラインモード（IN_MEMORY_STORE で 1 プロセス）用。
//   <dir>/audit-YYYY-MM.jsonl   1 行 1 件（JSON）。月ごとに分け、AUDIT_RETENTION_DAYS より古い月のファイルは消す
// 追記だけなので、途中で落ちても前の行は壊れない（壊れた行は読むときに飛ばす）。1 プロセスだけが使う前提。
import { appendFile, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  matchesAuditQuery,
  type AuditEvent,
  type AuditQuery,
  type IAuditRepository,
} from "@engine/backend/audit/types";

const FILE_PATTERN = /^audit-(\d{4})-(\d{2})\.jsonl$/;

export class FileAuditRepository implements IAuditRepository {
  private readonly dir: string;
  private readonly retentionDays: number;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dir: string, retentionDays: number) {
    this.dir = dir;
    this.retentionDays = retentionDays;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** 月のファイル（新しい順） */
  private async files(): Promise<string[]> {
    try {
      return (await readdir(this.dir))
        .filter((f) => FILE_PATTERN.test(f))
        .sort()
        .reverse();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  /** 保存期間より前の月のファイルを消す（月の最後の日が期限より前なら丸ごと古い） */
  private async prune(now: Date): Promise<void> {
    const cutoff = now.getTime() - this.retentionDays * 24 * 60 * 60 * 1000;
    for (const file of await this.files()) {
      const [, y, m] = FILE_PATTERN.exec(file)!;
      const endOfMonth = Date.UTC(Number(y), Number(m), 1);
      if (endOfMonth < cutoff) await rm(join(this.dir, file), { force: true });
    }
  }

  append(event: AuditEvent): Promise<void> {
    return this.serial(async () => {
      await mkdir(this.dir, { recursive: true });
      const file = `audit-${event.at.slice(0, 7)}.jsonl`;
      await appendFile(join(this.dir, file), `${JSON.stringify(event)}\n`);
      await this.prune(new Date(event.at));
    });
  }

  list(query: AuditQuery): Promise<AuditEvent[]> {
    return this.serial(async () => {
      const out: AuditEvent[] = [];
      for (const file of await this.files()) {
        const lines = (await readFile(join(this.dir, file), "utf8")).split("\n");
        for (let i = lines.length - 1; i >= 0 && out.length < query.limit; i--) {
          const line = lines[i]!.trim();
          if (!line) continue;
          let event: AuditEvent;
          try {
            event = JSON.parse(line) as AuditEvent;
          } catch {
            continue;
          }
          if (matchesAuditQuery(event, query)) out.push(event);
        }
        if (out.length >= query.limit) break;
      }
      return out;
    });
  }
}
