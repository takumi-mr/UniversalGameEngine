import { defineStore } from "pinia";
import { API_BASE_URL } from "@/config";
import { useAuthStore } from "@/store/auth";
import { refreshRemoteExtensions } from "@/extensionBundles/remoteExtensions";

/** GET /extensions/admin の 1 件（apps/backend/routes/extensions.ts の adminView と揃える） */
export interface AdminExtensionView {
  id: string;
  version: string;
  /** store: 管理画面からインストール / dir: サーバーの EXTENSIONS_DIR に手で置いたもの（ここからは変えられない） */
  source: "store" | "dir";
  enabled: boolean;
  /** その拡張機能の現行の版か（古い版は作成済みの部屋・リプレイのために残る） */
  active: boolean;
  games: { type: string; version: string; name: string }[];
  sdk: string;
  installedBy: string | null;
  installedAt: string | null;
}

/** インストール時の適合性テストの結果（@engine/shared/conformance の ConformanceReport） */
export interface ConformanceReportView {
  type: string;
  ok: boolean;
  checks: { name: string; ok: boolean; detail?: string }[];
}

/** 管理 API のエラー。`code` は i18n の `extensionsAdmin.errors.<code>` に対応する */
export class ExtensionAdminError extends Error {
  readonly code: string;
  readonly status: number;
  /** CONFORMANCE_FAILED のときの結果 */
  readonly reports?: ConformanceReportView[];
  constructor(code: string, status: number, message?: string, reports?: ConformanceReportView[]) {
    super(message ?? code);
    this.name = "ExtensionAdminError";
    this.code = code;
    this.status = status;
    this.reports = reports;
  }
}

export const useExtensionsAdminStore = defineStore("extensionsAdmin", {
  state: () => ({
    extensions: [] as AdminExtensionView[],
    loading: false,
  }),
  actions: {
    async request<T>(path: string, init: RequestInit = {}): Promise<T> {
      const auth = useAuthStore();
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}/extensions/admin${path}`, {
          ...init,
          headers: { Authorization: `Bearer ${auth.token ?? ""}`, ...(init.headers ?? {}) },
        });
      } catch {
        throw new ExtensionAdminError("NETWORK", 0);
      }
      const data: unknown = await res.json().catch(() => null);
      const body =
        typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
      if (!res.ok) {
        throw new ExtensionAdminError(
          typeof body.code === "string" ? body.code : `HTTP_${res.status}`,
          res.status,
          typeof body.error === "string" ? body.error : undefined,
          Array.isArray(body.details) ? (body.details as ConformanceReportView[]) : undefined,
        );
      }
      return data as T;
    },

    async fetchAll() {
      this.loading = true;
      try {
        this.extensions = await this.request<AdminExtensionView[]>("");
      } finally {
        this.loading = false;
      }
    },

    /** .ugex をアップロードしてインストールする。成功したらゲーム一覧にも反映する */
    async install(file: Blob): Promise<ConformanceReportView[]> {
      const result = await this.request<{ reports: ConformanceReportView[] }>("", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
      });
      await Promise.all([this.fetchAll(), refreshRemoteExtensions()]);
      return result.reports;
    },

    /** インストール済みの版を現行にする（戻す） */
    async activate(id: string, activeVersion: string) {
      await this.request("", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, activeVersion }),
      });
      await Promise.all([this.fetchAll(), refreshRemoteExtensions()]);
    },

    async setEnabled(id: string, enabled: boolean) {
      await this.request("", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, enabled }),
      });
      await Promise.all([this.fetchAll(), refreshRemoteExtensions()]);
    },
  },
});
