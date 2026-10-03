import { defineStore } from "pinia";
import { API_BASE_URL } from "@/config";
import { useAuthStore } from "@/store/auth";

/** GET /admins の 1 件（apps/backend/auth/admin.ts の AdminView と揃える） */
export interface AdminView {
  username: string;
  /** env: サーバーの環境変数 ADMIN_USERS（ここからは外せない） / granted: 管理画面で任命 */
  source: "env" | "granted";
  grantedBy: string | null;
  grantedAt: string | null;
  /** ユーザーとして登録済みか */
  registered: boolean;
}

/** 管理者 API のエラー。`code` は i18n の `adminUsers.errors.<code>` に対応する */
export class AdminApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number, message?: string) {
    super(message ?? code);
    this.name = "AdminApiError";
    this.code = code;
    this.status = status;
  }
}

export const useAdminsStore = defineStore("admins", {
  state: () => ({
    admins: [] as AdminView[],
    loading: false,
  }),
  actions: {
    async request<T>(path: string, init: RequestInit = {}): Promise<T> {
      const auth = useAuthStore();
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}/admins${path}`, {
          ...init,
          headers: { Authorization: `Bearer ${auth.token ?? ""}`, ...(init.headers ?? {}) },
        });
      } catch {
        throw new AdminApiError("NETWORK", 0);
      }
      const data: unknown = res.status === 204 ? null : await res.json().catch(() => null);
      const body =
        typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
      if (!res.ok) {
        throw new AdminApiError(
          typeof body.code === "string" ? body.code : `HTTP_${res.status}`,
          res.status,
          typeof body.error === "string" ? body.error : undefined,
        );
      }
      return data as T;
    },

    async fetchAll() {
      this.loading = true;
      try {
        this.admins = (await this.request<{ admins: AdminView[] }>("")).admins;
      } finally {
        this.loading = false;
      }
    },

    /** 登録済みのユーザーを管理者に任命する */
    async grant(username: string): Promise<AdminView> {
      const { admin } = await this.request<{ admin: AdminView }>("", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      });
      await this.fetchAll();
      return admin;
    },

    /** 管理画面で任命した管理者を解除する */
    async revoke(username: string) {
      await this.request(`/${encodeURIComponent(username)}`, { method: "DELETE" });
      await this.fetchAll();
    },
  },
});
