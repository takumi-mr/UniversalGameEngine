import { defineStore } from "pinia";
import { API_BASE_URL } from "@/config";

/** バックエンド（routes/auth.ts）が返すエラーコード + フロント側で付けるもの */
export type AuthErrorCode =
  | "USERNAME_INVALID"
  | "USERNAME_RESERVED"
  | "USERNAME_TAKEN"
  | "PASSWORD_TOO_SHORT"
  | "PASSWORD_TOO_LONG"
  | "PASSWORD_MISMATCH"
  | "INVALID_CREDENTIALS"
  | "DISPLAY_NAME_INVALID"
  | "RATE_LIMITED"
  | "NETWORK"
  | "UNKNOWN";

/** 認証に失敗したときに投げる。`code` を i18n の `auth.errors.<code>` に対応させて表示する */
export class AuthError extends Error {
  readonly code: AuthErrorCode;
  constructor(code: AuthErrorCode, message?: string) {
    super(message ?? code);
    this.name = "AuthError";
    this.code = code;
  }
}

const KNOWN_CODES: ReadonlySet<string> = new Set<AuthErrorCode>([
  "USERNAME_INVALID",
  "USERNAME_RESERVED",
  "USERNAME_TAKEN",
  "PASSWORD_TOO_SHORT",
  "PASSWORD_TOO_LONG",
  "PASSWORD_MISMATCH",
  "INVALID_CREDENTIALS",
  "DISPLAY_NAME_INVALID",
  "RATE_LIMITED",
  "NETWORK",
  "UNKNOWN",
]);

const toErrorCode = (code: unknown): AuthErrorCode =>
  typeof code === "string" && KNOWN_CODES.has(code) ? (code as AuthErrorCode) : "UNKNOWN";

interface AuthResponse {
  token: string;
  userId: string;
  displayName?: string;
}

/**
 * デスクトップ版のオフラインモードのホストは、main が手元のサーバーに作ったローカルの管理者アカウントで
 * ログインした状態で始める（electronAPI.localSession。サーバーはインメモリなので起動のたびに作り直す）
 */
function adoptLocalSession(): void {
  const local = typeof window !== "undefined" ? window.electronAPI?.localSession : undefined;
  if (!local) return;
  localStorage.setItem("game_username", local.userId);
  localStorage.setItem("game_token", local.token);
  localStorage.removeItem("game_display_name");
  localStorage.removeItem("game_is_guest");
}

export const useAuthStore = defineStore("auth", {
  state: () => {
    adoptLocalSession();
    return {
      username: localStorage.getItem("game_username") || null,
      displayName: localStorage.getItem("game_display_name") || null,
      token: localStorage.getItem("game_token") || null,
      isGuest: localStorage.getItem("game_is_guest") === "true",
      /** 管理者か（GET /auth/me。管理画面への導線を出すかの判断にだけ使い、権限はサーバーが API ごとに確かめる） */
      isAdmin: false,
      /** アカウントの登録日時（GET /auth/me。設定画面に出す） */
      createdAt: null as string | null,
    };
  },
  getters: {
    isLoggedIn: (state) => !!state.token && !!state.username,
    effectiveDisplayName: (state) => state.displayName || state.username || "",
  },
  actions: {
    /** `POST /auth/login` / `POST /auth/register` を呼び、成功したらトークンを保持する */
    async requestSession(path: "login" | "register", username: string, password: string) {
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}/auth/${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password }),
        });
      } catch {
        throw new AuthError("NETWORK");
      }

      const data: unknown = await res.json().catch(() => null);
      const body =
        typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
      if (!res.ok) {
        const message = typeof body.error === "string" ? body.error : undefined;
        throw new AuthError(toErrorCode(body.code), message);
      }
      if (typeof body.token !== "string" || typeof body.userId !== "string") {
        throw new AuthError("UNKNOWN");
      }
      const session: AuthResponse = { token: body.token, userId: body.userId };
      this.username = session.userId;
      this.displayName = null;
      this.token = session.token;
      this.isGuest = false;
      localStorage.setItem("game_username", session.userId);
      localStorage.setItem("game_token", session.token);
      localStorage.removeItem("game_display_name");
      localStorage.removeItem("game_is_guest");
    },
    async login(username: string, password: string) {
      await this.requestSession("login", username, password);
    },
    async register(username: string, password: string) {
      await this.requestSession("register", username, password);
    },
    /** `POST /auth/guest` を呼び、ゲストセッションを開始する */
    async loginAsGuest(displayName?: string) {
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}/auth/guest`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(displayName ? { displayName } : {}),
        });
      } catch {
        throw new AuthError("NETWORK");
      }

      const data: unknown = await res.json().catch(() => null);
      const body =
        typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
      if (!res.ok) {
        const message = typeof body.error === "string" ? body.error : undefined;
        throw new AuthError(toErrorCode(body.code), message);
      }
      if (typeof body.token !== "string" || typeof body.userId !== "string") {
        throw new AuthError("UNKNOWN");
      }
      const dName =
        typeof body.displayName === "string" ? body.displayName : displayName || "Guest";
      this.username = body.userId;
      this.displayName = dName;
      this.token = body.token;
      this.isGuest = true;
      this.isAdmin = false;
      localStorage.setItem("game_username", body.userId);
      localStorage.setItem("game_display_name", dName);
      localStorage.setItem("game_token", body.token);
      localStorage.setItem("game_is_guest", "true");
    },
    /** `PATCH /auth/guest` で表示名を変更し、新しいトークンを保存する */
    async updateDisplayName(displayName: string) {
      if (!this.token) throw new AuthError("NETWORK");
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}/auth/guest`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.token}`,
          },
          body: JSON.stringify({ displayName }),
        });
      } catch {
        throw new AuthError("NETWORK");
      }

      const data: unknown = await res.json().catch(() => null);
      const body =
        typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
      if (!res.ok) {
        const message = typeof body.error === "string" ? body.error : undefined;
        throw new AuthError(toErrorCode(body.code), message);
      }
      if (typeof body.token !== "string") {
        throw new AuthError("UNKNOWN");
      }
      const dName = typeof body.displayName === "string" ? body.displayName : displayName;
      this.displayName = dName;
      this.token = body.token;
      localStorage.setItem("game_display_name", dName);
      localStorage.setItem("game_token", body.token);
    },
    /** `POST /auth/password` でパスワードを変える（登録ユーザーのみ）。トークンはそのまま使える */
    async changePassword(currentPassword: string, newPassword: string) {
      if (!this.token) throw new AuthError("NETWORK");
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}/auth/password`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.token}`,
          },
          body: JSON.stringify({ currentPassword, newPassword }),
        });
      } catch {
        throw new AuthError("NETWORK");
      }
      if (res.ok) return;
      const data: unknown = await res.json().catch(() => null);
      const body =
        typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
      const message = typeof body.error === "string" ? body.error : undefined;
      throw new AuthError(toErrorCode(body.code), message);
    },
    /** GET /auth/me でプロフィール（管理者か、ゲストか）を取り直す。失敗したら管理者ではない扱い */
    async fetchProfile() {
      if (!this.token) {
        this.isAdmin = false;
        return;
      }
      try {
        const res = await fetch(`${API_BASE_URL}/auth/me`, {
          headers: { Authorization: `Bearer ${this.token}` },
        });
        const body: unknown = res.ok ? await res.json() : null;
        if (typeof body === "object" && body !== null) {
          const p = body as {
            isAdmin?: unknown;
            displayName?: unknown;
            isGuest?: unknown;
            createdAt?: unknown;
          };
          this.isAdmin = p.isAdmin === true;
          this.createdAt = typeof p.createdAt === "string" ? p.createdAt : null;
          if (p.isGuest === true) {
            this.isGuest = true;
            localStorage.setItem("game_is_guest", "true");
            if (typeof p.displayName === "string") {
              this.displayName = p.displayName;
              localStorage.setItem("game_display_name", p.displayName);
            }
          }
        } else {
          this.isAdmin = false;
        }
      } catch {
        this.isAdmin = false;
      }
    },
    logout() {
      this.isAdmin = false;
      this.createdAt = null;
      this.isGuest = false;
      this.username = null;
      this.displayName = null;
      this.token = null;
      localStorage.removeItem("game_username");
      localStorage.removeItem("game_display_name");
      localStorage.removeItem("game_token");
      localStorage.removeItem("game_is_guest");
    },
  },
});
