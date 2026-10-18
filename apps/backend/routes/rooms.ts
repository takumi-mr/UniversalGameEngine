import { Router } from "express";
import { authedUserId, requireAuth } from "@engine/backend/auth/middleware";
import { repo } from "@engine/backend/store/sessionStore";
import { countRoomSockets } from "@engine/backend/network/io";
import type { BotSpec } from "@engine/shared/stores/repository";
import { effectiveDeadline, isAsyncGame } from "@engine/sdk";

const router = Router();

// /rooms 配下はすべて認証が必要
router.use(requireAuth);

interface RoomSummary {
  id: string;
  type: string;
  playerCount: number;
  /** 着席している AI ボット（外部の gRPC ボットが自分の席を見つけるために使う） */
  bots: BotSpec[];
  /** プライベートの部屋（入るには PIN が要る。PIN そのものは返さない） */
  private: boolean;
  /** 対局の状態。終局した部屋は、自動で片付けられるまでリプレイ（GET /replays/:id）を見られる */
  status?: "WAITING" | "PLAYING" | "FINISHED";
}

/** 自分が着席している部屋（/rooms/my）。非同期対局で「どこが自分の番か」を一覧で出すための項目つき */
interface MyRoomSummary extends RoomSummary {
  status: "WAITING" | "PLAYING" | "FINISHED";
  /** 非同期対局（1 手 N 日）か */
  async: boolean;
  /** 自分が手番か */
  isMyTurn: boolean;
  /** 今の手番の締切（epoch ms） */
  deadline?: number;
}

/**
 * ルーム一覧はリポジトリ（全インスタンス共通）から取り、在室数はアダプタ越しにクラスタ全体で数える。
 * このインスタンスのメモリにあるセッションだけを返すと、別インスタンスで作られた部屋が見えない。
 */
const listRooms = async (filter?: (type: string) => boolean): Promise<RoomSummary[]> => {
  const all = await repo.listSessions();
  const matched = filter ? all.filter((s) => filter(s.type)) : all;
  return Promise.all(
    matched.map(async ({ gameId, type }) => {
      const [playerCount, record] = await Promise.all([
        countRoomSockets(gameId),
        repo.loadSession(gameId),
      ]);
      return {
        id: gameId,
        type,
        playerCount,
        bots: record?.bots ?? [],
        private: !!record?.access,
        ...(record?.state.status ? { status: record.state.status } : {}),
      };
    }),
  );
};

// アクティブなルーム一覧の取得
router.get("/", async (_req, res) => {
  try {
    res.json({ rooms: await listRooms() });
  } catch (err) {
    console.error("[/rooms] Error:", err);
    res.status(500).json({ error: "Failed to list rooms" });
  }
});

// ログインユーザーが参加しているルーム一覧
router.get("/my", async (_req, res) => {
  const userId = authedUserId(res);

  try {
    const all = await repo.listSessions();
    const mine: MyRoomSummary[] = [];
    const isMe = (p: unknown) => typeof p === "string" && p.toLowerCase() === userId.toLowerCase();
    for (const { gameId, type } of all) {
      const record = await repo.loadSession(gameId);
      const state = record?.state;
      const players = state?.players ? Object.values(state.players) : [];
      // Case-insensitive comparison
      if (!state || !players.some(isMe)) continue;
      const playing = state.status === "PLAYING";
      const deadline = playing ? effectiveDeadline(state) : undefined;
      mine.push({
        id: gameId,
        type,
        playerCount: await countRoomSockets(gameId),
        bots: record?.bots ?? [],
        private: !!record?.access,
        status: state.status,
        async: isAsyncGame(state),
        isMyTurn: playing && (state.activePlayers ?? []).some(isMe),
        ...(deadline !== undefined ? { deadline } : {}),
      });
    }
    // 自分の番の部屋を先に、その中では締切の近い順
    mine.sort(
      (a, b) =>
        Number(b.isMyTurn) - Number(a.isMyTurn) ||
        (a.deadline ?? Infinity) - (b.deadline ?? Infinity),
    );
    res.json({ rooms: mine });
  } catch (err) {
    console.error("[/rooms/my] Error:", err);
    res.status(500).json({ error: "Failed to list rooms" });
  }
});

// ゲーム種別ごとのルーム一覧
router.get("/:gameType", async (req, res) => {
  const gameType = req.params.gameType.toLowerCase();
  try {
    res.json({ rooms: await listRooms((type) => type.toLowerCase() === gameType) });
  } catch (err) {
    console.error(`[/rooms/${gameType}] Error:`, err);
    res.status(500).json({ error: "Failed to list rooms" });
  }
});

export default router;
