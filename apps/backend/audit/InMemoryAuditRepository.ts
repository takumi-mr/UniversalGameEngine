// apps/backend/audit/InMemoryAuditRepository.ts
// IN_MEMORY_STORE / テスト用。新しいものから max 件だけ持つ（古いものは捨てる）
import {
  matchesAuditQuery,
  type AuditEvent,
  type AuditQuery,
  type IAuditRepository,
} from "@engine/backend/audit/types";

export class InMemoryAuditRepository implements IAuditRepository {
  private events: AuditEvent[] = [];
  private readonly max: number;

  constructor(max = 10_000) {
    this.max = max;
  }

  async append(event: AuditEvent): Promise<void> {
    this.events.push(structuredClone(event));
    if (this.events.length > this.max) this.events.splice(0, this.events.length - this.max);
  }

  async list(query: AuditQuery): Promise<AuditEvent[]> {
    const out: AuditEvent[] = [];
    for (let i = this.events.length - 1; i >= 0 && out.length < query.limit; i--) {
      const event = this.events[i]!;
      if (matchesAuditQuery(event, query)) out.push(structuredClone(event));
    }
    return out;
  }

  /** テスト用: すべて消す */
  clear(): void {
    this.events = [];
  }
}
