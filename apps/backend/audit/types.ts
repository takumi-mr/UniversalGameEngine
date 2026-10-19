// apps/backend/audit/types.ts
//
// 監査ログ: 管理・認証まわりの操作を「誰が・いつ・何を・何に・結果」で残す（後から調べられるように）。
// 秘密（パスワード・トークン・PIN）は detail に入れない。

/** 記録する操作 */
export const AUDIT_ACTIONS = [
  // 認証
  "auth.register",
  "auth.login",
  "auth.login_failed",
  "auth.password_changed",
  "auth.password_change_failed",
  // 管理者
  "admin.grant",
  "admin.revoke",
  // 拡張機能
  "extension.install",
  "extension.install_failed",
  "extension.signature_added",
  "extension.enable",
  "extension.disable",
  "extension.activate",
  "extension.revoke",
  "extension.unrevoke",
  // 拡張機能のリポジトリ（ストア）
  "repository.add",
  "repository.remove",
  // 登録済みボット
  "bot.create",
  "bot.update",
  "bot.token_rotated",
  "bot.delete",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const isAuditAction = (value: unknown): value is AuditAction =>
  typeof value === "string" && (AUDIT_ACTIONS as readonly string[]).includes(value);

/** 1 件の記録 */
export interface AuditEvent {
  /** 一意の ID（UUID） */
  id: string;
  /** ISO 8601 */
  at: string;
  /** 操作した人（ユーザー名）。ログインの失敗などで分からなければ、入力された名前か null */
  actor: string | null;
  action: AuditAction;
  outcome: "success" | "failure";
  /** 対象（拡張機能の id・ユーザー名・ボットの id など） */
  target?: { type: string; id: string };
  /** 補足（版・理由・エラーのコードなど。秘密は入れない） */
  detail?: Record<string, string | number | boolean | null>;
  /** 接続元 IP（Express の req.ip。TRUST_PROXY で X-Forwarded-For から取る） */
  ip?: string;
  /** 記録したインスタンス */
  instance?: string;
}

/** 一覧の絞り込み（新しい順） */
export interface AuditQuery {
  action?: AuditAction;
  actor?: string;
  outcome?: "success" | "failure";
  /** この時刻（ISO 8601）より前のもの（続きを読む） */
  before?: string;
  limit: number;
}

/** 監査ログの保存先。追記と新しい順の一覧だけ（書き換え・削除の口は持たない） */
export interface IAuditRepository {
  append(event: AuditEvent): Promise<void>;
  list(query: AuditQuery): Promise<AuditEvent[]>;
}

/** 絞り込みに合うか（インメモリ・ファイルの実装が使う） */
export function matchesAuditQuery(event: AuditEvent, query: AuditQuery): boolean {
  if (query.action && event.action !== query.action) return false;
  if (query.actor && event.actor?.toLowerCase() !== query.actor.toLowerCase()) return false;
  if (query.outcome && event.outcome !== query.outcome) return false;
  if (query.before && !(event.at < query.before)) return false;
  return true;
}
