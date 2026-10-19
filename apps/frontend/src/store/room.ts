import { defineStore } from "pinia";
import { API_BASE_URL } from "@/config";
import { useAuthStore } from "@/store/auth";

/** バックエンド /rooms API が返すルーム 1 件（apps/backend/routes/rooms.ts の RoomSummary と揃える） */
export interface RoomSummary {
  id: string;
  type: string;
  playerCount: number;
  /** プライベートの部屋（入るには PIN が要る） */
  private?: boolean;
  /** 対局の状態。終局した部屋は、自動で片付けられるまでリプレイを見られる */
  status?: "WAITING" | "PLAYING" | "FINISHED";
  // 以下は /rooms/my（自分が着席している部屋）だけが返す
  /** 非同期対局（1 手 N 日）か */
  async?: boolean;
  /** 自分が手番か */
  isMyTurn?: boolean;
  /** 今の手番の締切（epoch ms） */
  deadline?: number;
}

export const useRoomStore = defineStore("room", {
  state: () => ({
    rooms: [] as RoomSummary[],
    loading: false,
    lastFetchedType: null as string | null,
  }),
  actions: {
    async fetchRooms(gameType: string) {
      this.loading = true;
      try {
        const res = await fetch(`${API_BASE_URL}/rooms/${gameType}`, {
          headers: { Authorization: `Bearer ${useAuthStore().token ?? ""}` },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: { rooms: RoomSummary[] } = await res.json();
        this.rooms = data.rooms;
        this.lastFetchedType = gameType;
      } catch (err) {
        console.error("Failed to fetch rooms:", err);
      } finally {
        this.loading = false;
      }
    },
    clearRooms() {
      this.rooms = [];
      this.lastFetchedType = null;
    },
  },
});
