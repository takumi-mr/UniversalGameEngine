// apps/backend/asyncPlay/turnNotifier.ts
//
// 非同期対局（state.turnClock.async）の通知。手番が回ってきたプレイヤーと、終局したときの全プレイヤーに知らせる。
// 送り先は登録された通知の係（TurnNotifier）で、既定は Socket.IO のユーザーごとのルーム（`user:<userId>`）。
// 接続していれば対局画面を開いていなくても届き（フロントは OS の通知も出す）、Redis アダプタならクラスタ全体に届く。
// 接続していない人への通知（Web Push・メールなど）は registerTurnNotifier で係を足す。
//
// 通知は commit（保存）の後に、対局を進めたインスタンスだけが送る。同じ手番を二度知らせないように、
// 知らせた手番（turnClock.sequence）をセッション記録（turnNoticeKey）に残す（sessionStore.ts）。
import { getIoInstance } from "@engine/backend/network/io";

export interface TurnNotice {
  /** turn: 手番が回ってきた / finished: 対局が終わった */
  kind: "turn" | "finished";
  gameId: string;
  gameType: string;
  /** 知らせる相手 */
  userId: string;
  /** 手番の締切（epoch ms）。kind が turn のとき */
  deadline?: number;
}

export type TurnNotifier = (notice: TurnNotice) => void | Promise<void>;

/** ユーザーごとの Socket.IO ルーム（接続時に入る。socket/index.ts） */
export const userRoom = (userId: string) => `user:${userId}`;

/** 既定の係: そのユーザーの全ソケットへ `turn-notification` を送る */
const socketNotifier: TurnNotifier = (notice) => {
  try {
    getIoInstance().to(userRoom(notice.userId)).emit("turn-notification", notice);
  } catch {
    // Socket.IO 未初期化（gRPC だけのテスト等）なら送らない
  }
};

const notifiers: TurnNotifier[] = [socketNotifier];

/** 通知の係を足す（Web Push・メール・Webhook など）。戻り値で外せる */
export function registerTurnNotifier(notifier: TurnNotifier): () => void {
  notifiers.push(notifier);
  return () => {
    const i = notifiers.indexOf(notifier);
    if (i >= 0) notifiers.splice(i, 1);
  };
}

/** 全部の係に送る。係の失敗は対局を止めない */
export async function sendTurnNotices(notices: TurnNotice[]): Promise<void> {
  await Promise.all(
    notices.flatMap((notice) =>
      notifiers.map(async (notify) => {
        try {
          await notify(notice);
        } catch (err) {
          console.error(`[TurnNotifier] Failed to notify ${notice.userId}:`, err);
        }
      }),
    ),
  );
}
