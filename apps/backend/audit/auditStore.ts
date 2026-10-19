// apps/backend/audit/auditStore.ts
//
// 監査ログの保存先の切り替えと、記録の口（recordAudit）。
// 保存先はほかのリポジトリと同じ基準: AUDIT_LOG_DIR があればファイル（デスクトップ版のオフラインモード）、
// IN_MEMORY_STORE / テストならインメモリ、それ以外は MongoDB。
import { randomUUID } from "node:crypto";
import type { Request } from "express";
import {
  AUDIT_LOG_DIR,
  AUDIT_RETENTION_DAYS,
  MONGO_URL,
  useInMemoryStore,
} from "@engine/backend/config";
import { FileAuditRepository } from "@engine/backend/audit/FileAuditRepository";
import { InMemoryAuditRepository } from "@engine/backend/audit/InMemoryAuditRepository";
import { MongoAuditRepository } from "@engine/backend/audit/MongoAuditRepository";
import type { AuditEvent, IAuditRepository } from "@engine/backend/audit/types";
import { INSTANCE_ID } from "@engine/backend/network/io";
import { logEvent } from "@engine/backend/observability/logger";
import { auditEvents } from "@engine/backend/observability/metrics";

function createAuditRepository(): IAuditRepository {
  if (AUDIT_LOG_DIR) return new FileAuditRepository(AUDIT_LOG_DIR, AUDIT_RETENTION_DAYS);
  if (useInMemoryStore()) return new InMemoryAuditRepository();
  return new MongoAuditRepository(MONGO_URL, AUDIT_RETENTION_DAYS);
}

export const auditRepo: IAuditRepository = createAuditRepository();

/** 記録する内容（id・時刻・接続元・インスタンスは recordAudit が埋める） */
export type AuditInput = Omit<AuditEvent, "id" | "at" | "ip" | "instance">;

/**
 * 操作を監査ログに残す。保存に失敗しても操作そのものは止めない（エラーログに残す）ので、await しなくてよい。
 * ログ（標準出力）にも同じ内容を 1 行出すので、保存先が落ちていてもログ基盤からたどれる
 * @param req 接続元 IP を取る要求（無ければ null）
 */
export async function recordAudit(req: Request | null, input: AuditInput): Promise<void> {
  const event: AuditEvent = {
    id: randomUUID(),
    at: new Date().toISOString(),
    ...input,
    ...(req?.ip ? { ip: req.ip } : {}),
    instance: INSTANCE_ID,
  };
  auditEvents.inc({ action: event.action, outcome: event.outcome });
  logEvent(event.outcome === "failure" ? "warn" : "info", "[audit]", {
    action: event.action,
    outcome: event.outcome,
    actor: event.actor,
    target: event.target ? `${event.target.type}:${event.target.id}` : undefined,
    detail: event.detail,
    ip: event.ip,
    auditId: event.id,
  });
  try {
    await auditRepo.append(event);
  } catch (err) {
    console.error("[audit] failed to store event:", event.action, err);
  }
}
