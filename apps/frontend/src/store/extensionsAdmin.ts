import { defineStore } from "pinia";
import { API_BASE_URL } from "@/config";
import { useAuthStore } from "@/store/auth";
import { refreshRemoteExtensions } from "@/extensionBundles/remoteExtensions";

/** 読み込んだ版の署名 */
export type SignatureView =
  | { status: "trusted"; keyId: string; keyName: string }
  /** 署名は無いが、サーバーの EXTENSION_ALLOW_UNSIGNED（開発用）で読み込んだ */
  | { status: "unsigned-allowed" };

/** 読み込まなかった理由 */
export interface RejectionView {
  code: "UNSIGNED" | "UNTRUSTED_KEY" | "INVALID_SIGNATURE" | "REVOKED" | "LOAD_FAILED";
  message: string;
  keyId: string | null;
  revoked: { version: string; reason?: string; by: string; at: string } | null;
}

/**
 * GET /extensions/admin の 1 件（apps/backend/routes/extensions.ts の adminView / rejectedView と揃える）。
 * state: "loaded" は読み込んだ版（signature あり）、"rejected" は読み込まなかった版（rejection あり。署名・停止など）
 */
export interface AdminExtensionView {
  id: string;
  version: string;
  /** store: 管理画面からインストール / dir: サーバーの EXTENSIONS_DIR に手で置いたもの（ここからは変えられない） */
  source: "store" | "dir";
  state: "loaded" | "rejected";
  signature?: SignatureView;
  rejection?: RejectionView;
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

/** ストアに出すゲーム（@engine/sdk/extension/repository の RepositoryGame） */
export interface CatalogGameView {
  type: string;
  version: string;
  name: string;
  description?: string;
  emoji?: string;
  minPlayers?: number;
  maxPlayers?: number;
  category?: string;
  messages?: Record<string, { name?: string; description?: string }>;
}

/** ストアの 1 つの版（apps/backend/extensions/repositories.ts の CatalogVersionView と揃える） */
export interface CatalogVersionView {
  version: string;
  sdk: string;
  /** このサーバーで動かせるか */
  compatible: boolean;
  size: number;
  publishedAt: string | null;
  signedBy: string | null;
  games: CatalogGameView[];
}

/** ストアの 1 つの拡張機能（CatalogEntryView と揃える） */
export interface CatalogEntryView {
  repository: string;
  repositoryName: string;
  id: string;
  name: string;
  description: string | null;
  author: string | null;
  homepage: string | null;
  tags: string[];
  latest: CatalogVersionView;
  versions: CatalogVersionView[];
  installed: {
    versions: string[];
    activeVersion: string | null;
    enabled: boolean;
    source: "store" | "dir";
  } | null;
  status: "available" | "installed" | "update" | "incompatible";
}

/** 登録したリポジトリ（RepositorySourceView / CatalogRepositoryView と揃える） */
export interface RepositorySourceView {
  url: string;
  name: string | null;
  origin: "env" | "admin";
  hasToken: boolean;
  addedBy: string | null;
  addedAt: string | null;
}

export interface CatalogRepositoryView extends RepositorySourceView {
  ok: boolean;
  error: string | null;
  title: string | null;
  description: string | null;
  fetchedAt: string | null;
  count: number;
}

export const useExtensionsAdminStore = defineStore("extensionsAdmin", {
  state: () => ({
    extensions: [] as AdminExtensionView[],
    loading: false,
    /** ストア（リポジトリのカタログをまとめたもの） */
    catalog: [] as CatalogEntryView[],
    repositories: [] as CatalogRepositoryView[],
    catalogLoading: false,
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

    /**
     * .ugex をアップロードしてインストールする（インストール済みの同じ版なら署名を付ける。signatureAdded）。
     * 成功したらゲーム一覧にも反映する
     */
    async install(
      file: Blob,
    ): Promise<{ reports: ConformanceReportView[]; signatureAdded: boolean }> {
      const result = await this.request<{
        reports: ConformanceReportView[];
        signatureAdded?: boolean;
      }>("", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
      });
      await Promise.all([this.fetchAll(), refreshRemoteExtensions()]);
      return { reports: result.reports, signatureAdded: result.signatureAdded ?? false };
    },

    /**
     * その版を止める（revoked: true）・止めるのをやめる（false）。
     * 結果の status は revoked / loaded（やめて読み込んだ）/ rejected（やめたが読み込めなかった）
     */
    async setRevoked(
      id: string,
      version: string,
      revoked: boolean,
      reason?: string,
    ): Promise<"revoked" | "loaded" | "rejected"> {
      const result = await this.request<{ status: "revoked" | "loaded" | "rejected" }>("", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, version, revoked, ...(reason ? { reason } : {}) }),
      });
      await Promise.all([this.fetchAll(), refreshRemoteExtensions()]);
      return result.status;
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

    /** ストアの一覧（refresh ならサーバーが覚えたカタログを読み直させる） */
    async fetchCatalog(refresh = false) {
      this.catalogLoading = true;
      try {
        const result = await this.request<{
          repositories: CatalogRepositoryView[];
          extensions: CatalogEntryView[];
        }>(`/catalog${refresh ? "?refresh=1" : ""}`);
        this.catalog = result.extensions;
        this.repositories = result.repositories;
      } finally {
        this.catalogLoading = false;
      }
    },

    /** ストアからインストールする（version が無ければ動かせる版のうち一番新しいもの）。ゲーム一覧にも反映する */
    async installFromCatalog(
      repository: string,
      id: string,
      version?: string,
    ): Promise<{ version: string; reports: ConformanceReportView[] }> {
      const result = await this.request<{
        extension: AdminExtensionView;
        reports: ConformanceReportView[];
      }>("/catalog/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repository, id, ...(version ? { version } : {}) }),
      });
      await Promise.all([this.fetchCatalog(), this.fetchAll(), refreshRemoteExtensions()]);
      return { version: result.extension.version, reports: result.reports };
    },

    /** リポジトリを足す（サーバーがカタログを読めることを確かめる） */
    async addRepository(input: { url: string; name?: string; token?: string }) {
      await this.request<RepositorySourceView>("/repositories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      await this.fetchCatalog();
    },

    async removeRepository(url: string) {
      await this.request(`/repositories?url=${encodeURIComponent(url)}`, { method: "DELETE" });
      await this.fetchCatalog();
    },
  },
});
