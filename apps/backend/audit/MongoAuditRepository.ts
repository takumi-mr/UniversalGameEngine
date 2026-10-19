// apps/backend/audit/MongoAuditRepository.ts
//
// MongoDB（`game_platform.audit_log`）に監査ログを残す。保存期間（AUDIT_RETENTION_DAYS）は TTL インデックスで
// MongoDB が消す。一覧は at の新しい順（at・action・actor のインデックス）。
import { MongoClient, type Db } from "mongodb";
import type { AuditEvent, AuditQuery, IAuditRepository } from "@engine/backend/audit/types";

type AuditDocument = Omit<AuditEvent, "id" | "at"> & { _id: string; at: Date };

export class MongoAuditRepository implements IAuditRepository {
  private readonly client: MongoClient;
  private readonly db: Db;
  private readonly retentionDays: number;
  private indexes: Promise<unknown> | null = null;

  constructor(mongoUrl: string, retentionDays: number) {
    this.client = new MongoClient(mongoUrl);
    this.db = this.client.db("game_platform");
    this.retentionDays = retentionDays;
  }

  private get events() {
    return this.db.collection<AuditDocument>("audit_log");
  }

  /** インデックスを一度だけ作る（TTL・一覧の並び・絞り込み） */
  private ensureIndexes(): Promise<unknown> {
    this.indexes ??= Promise.all([
      this.events.createIndex(
        { at: 1 },
        { name: "ttl_at", expireAfterSeconds: this.retentionDays * 24 * 60 * 60 },
      ),
      this.events.createIndex({ action: 1, at: -1 }),
      this.events.createIndex({ actor: 1, at: -1 }),
    ]).catch((err: unknown) => {
      this.indexes = null;
      throw err;
    });
    return this.indexes;
  }

  async append(event: AuditEvent): Promise<void> {
    await this.ensureIndexes();
    const { id, at, ...rest } = event;
    await this.events.insertOne({ _id: id, at: new Date(at), ...rest });
  }

  async list(query: AuditQuery): Promise<AuditEvent[]> {
    await this.ensureIndexes();
    const filter: Record<string, unknown> = {};
    if (query.action) filter.action = query.action;
    if (query.outcome) filter.outcome = query.outcome;
    // ユーザー名は大文字小文字を区別しない（記録は入力どおり）
    if (query.actor) {
      filter.actor = {
        $regex: `^${query.actor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
        $options: "i",
      };
    }
    if (query.before) filter.at = { $lt: new Date(query.before) };
    const docs = await this.events.find(filter).sort({ at: -1 }).limit(query.limit).toArray();
    return docs.map(({ _id, at, ...rest }) => ({ id: _id, at: at.toISOString(), ...rest }));
  }
}
