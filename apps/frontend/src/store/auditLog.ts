import { defineStore } from "pinia";
import { API_BASE_URL } from "@/config";
import { useAuthStore } from "@/store/auth";

/** GET /audit の 1 件（apps/backend/audit/types.ts の AuditEvent と揃える） */
export interface AuditEventView {
  id: string;
  at: string;
  actor: string | null;
  action: string;
  outcome: "success" | "failure";
  target?: { type: string; id: string };
  detail?: Record<string, string | number | boolean | null>;
  ip?: string;
  instance?: string;
}

export interface AuditFilter {
  action?: string;
  actor?: string;
  outcome?: "success" | "failure";
}

/** 監査ログ API のエラー。`code` は i18n の `auditLog.errors.<code>` に対応する */
export class AuditApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number, message?: string) {
    super(message ?? code);
    this.name = "AuditApiError";
    this.code = code;
    this.status = status;
  }
}

interface AuditPage {
  events: AuditEventView[];
  next: string | null;
  actions: string[];
}

const PAGE_SIZE = 50;

export const useAuditLogStore = defineStore("auditLog", {
  state: () => ({
    events: [] as AuditEventView[],
    /** 続きがあるときの before（無ければ null） */
    next: null as string | null,
    /** サーバーが知っている操作の一覧（絞り込みの選択肢） */
    actions: [] as string[],
    filter: {} as AuditFilter,
    loading: false,
  }),
  actions: {
    async request(params: URLSearchParams): Promise<AuditPage> {
      const auth = useAuthStore();
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}/audit?${params.toString()}`, {
          headers: { Authorization: `Bearer ${auth.token ?? ""}` },
        });
      } catch {
        throw new AuditApiError("NETWORK", 0);
      }
      const data: unknown = await res.json().catch(() => null);
      const body =
        typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
      if (!res.ok) {
        throw new AuditApiError(
          typeof body.code === "string" ? body.code : `HTTP_${res.status}`,
          res.status,
          typeof body.error === "string" ? body.error : undefined,
        );
      }
      return data as AuditPage;
    },

    params(before?: string): URLSearchParams {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      const { action, actor, outcome } = this.filter;
      if (action) params.set("action", action);
      if (actor?.trim()) params.set("actor", actor.trim());
      if (outcome) params.set("outcome", outcome);
      if (before) params.set("before", before);
      return params;
    },

    /** 絞り込みを変えて最初から読む */
    async fetchFirst(filter?: AuditFilter) {
      if (filter) this.filter = { ...filter };
      this.loading = true;
      try {
        const page = await this.request(this.params());
        this.events = page.events;
        this.next = page.next;
        this.actions = page.actions;
      } finally {
        this.loading = false;
      }
    },

    /** 続きを読む */
    async fetchMore() {
      if (!this.next) return;
      this.loading = true;
      try {
        const page = await this.request(this.params(this.next));
        this.events = [...this.events, ...page.events];
        this.next = page.next;
      } finally {
        this.loading = false;
      }
    },
  },
});
