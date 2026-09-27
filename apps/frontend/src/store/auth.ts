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
  "RATE_LIMITED",
  "NETWORK",
  "UNKNOWN",
]);

const toErrorCode = (code: unknown): AuthErrorCode =>
  typeof code === "string" && KNOWN_CODES.has(code) ? (code as AuthErrorCode) : "UNKNOWN";

interface AuthResponse {
  token: string;
  userId: string;
}

export const useAuthStore = defineStore("auth", {
  state: () => ({
    username: localStorage.getItem("game_username") || null,
    token: localStorage.getItem("game_token") || null,
    /** 管理者か（GET /auth/me。管理画面への導線を出すかの判断にだけ使い、権限はサーバーが API ごとに確かめる） */
    isAdmin: false,
  }),
  getters: {
    isLoggedIn: (state) => !!state.token && !!state.username,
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
      this.token = session.token;
      localStorage.setItem("game_username", session.userId);
      localStorage.setItem("game_token", session.token);
    },
    async login(username: string, password: string) {
      await this.requestSession("login", username, password);
    },
    async register(username: string, password: string) {
      await this.requestSession("register", username, password);
    },
    /** GET /auth/me でプロフィール（管理者か）を取り直す。失敗したら管理者ではない扱い */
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
        this.isAdmin =
          typeof body === "object" &&
          body !== null &&
          (body as { isAdmin?: unknown }).isAdmin === true;
      } catch {
        this.isAdmin = false;
      }
    },
    logout() {
      this.isAdmin = false;
      this.username = null;
      this.token = null;
      localStorage.removeItem("game_username");
      localStorage.removeItem("game_token");
    },
  },
});
