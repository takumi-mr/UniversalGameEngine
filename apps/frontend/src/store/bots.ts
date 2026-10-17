import { defineStore } from "pinia";
import { API_BASE_URL } from "@/config";
import { useAuthStore } from "@/store/auth";

/** バックエンド /bots API が返すボット 1 件（apps/backend/bots/service.ts の BotView と揃える） */
export interface BotView {
  id: string;
  name: string;
  ownerUserId: string;
  gameTypes: string[];
  visibility: "public" | "private";
  online: boolean;
  /** 評価の依頼を受け付けて待ち受けている（リプレイの解析の評価器に選べる） */
  evaluator: boolean;
  /** 自分が所有者か */
  mine: boolean;
  createdAt: string;
}

export interface BotInput {
  name: string;
  gameTypes: string[];
  visibility: "public" | "private";
}

/** /bots API のエラー。`code` は i18n の `bots.errors.<code>` に対応する */
export class BotApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number, message?: string) {
    super(message ?? code);
    this.name = "BotApiError";
    this.code = code;
    this.status = status;
  }
}

/** 部屋作成画面で登録済みボットを席に割り当てるときの playersConfig の値 */
export const botSlotValue = (botId: string) => `bot:${botId}`;
export const isBotSlot = (slotType: string) => slotType.startsWith("bot:");

export const useBotStore = defineStore("bots", {
  state: () => ({
    /** 自分のボット（/bots/mine） */
    mine: [] as BotView[],
    /** 部屋作成時に選べるボット（/bots?gameType=） */
    available: [] as BotView[],
    /** ボットが指せるゲームタイプ（/bots/game-types） */
    playableGameTypes: [] as string[],
    loading: false,
  }),
  actions: {
    async request<T>(path: string, init: RequestInit = {}): Promise<T> {
      const auth = useAuthStore();
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}${path}`, {
          ...init,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${auth.token ?? ""}`,
            ...(init.headers ?? {}),
          },
        });
      } catch {
        throw new BotApiError("NETWORK", 0);
      }
      const data: unknown = await res.json().catch(() => null);
      const body =
        typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
      if (!res.ok) {
        const code = typeof body.code === "string" ? body.code : "UNKNOWN";
        const message = typeof body.error === "string" ? body.error : undefined;
        throw new BotApiError(code, res.status, message);
      }
      return body as T;
    },

    async fetchMine() {
      this.loading = true;
      try {
        const { bots } = await this.request<{ bots: BotView[] }>("/bots/mine");
        this.mine = bots;
      } finally {
        this.loading = false;
      }
    },

    async fetchAvailable(gameType: string) {
      const { bots } = await this.request<{ bots: BotView[] }>(
        `/bots?gameType=${encodeURIComponent(gameType)}`,
      );
      this.available = bots;
      return bots;
    },

    async fetchPlayableGameTypes() {
      const { gameTypes } = await this.request<{ gameTypes: string[] }>("/bots/game-types");
      this.playableGameTypes = gameTypes;
      return gameTypes;
    },

    /** 登録する。戻り値の token はこのとき 1 回しか得られない */
    async register(input: BotInput): Promise<{ bot: BotView; token: string }> {
      const result = await this.request<{ bot: BotView; token: string }>("/bots", {
        method: "POST",
        body: JSON.stringify(input),
      });
      this.mine = [...this.mine, result.bot];
      return result;
    },

    async update(id: string, patch: Partial<BotInput>): Promise<BotView> {
      const bot = await this.request<BotView>(`/bots/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      this.mine = this.mine.map((b) => (b.id === id ? bot : b));
      return bot;
    },

    async rotateToken(id: string): Promise<string> {
      const { token } = await this.request<{ token: string }>(`/bots/${id}/token`, {
        method: "POST",
      });
      return token;
    },

    async remove(id: string) {
      await this.request<{ success: boolean }>(`/bots/${id}`, { method: "DELETE" });
      this.mine = this.mine.filter((b) => b.id !== id);
    },
  },
});
