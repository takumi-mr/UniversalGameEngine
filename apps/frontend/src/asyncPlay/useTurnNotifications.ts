// apps/frontend/src/asyncPlay/useTurnNotifications.ts
//
// 非同期対局の通知を受け取る。ログインしている間はアプリ全体で 1 本のソケットを開き、サーバーが
// ユーザーごとのルーム（`user:<userId>`）に送る `turn-notification` を待つ（apps/backend/asyncPlay/turnNotifier.ts）。
//   - 画面内: 通知のバー（App.vue の TurnNotificationBar）。その対局を開いている間は出さない
//   - OS の通知: 許可されていて、アプリが裏にあるときだけ（ブラウザの Notification。Electron でもそのまま使える）
// 接続していない間の通知（Web Push など）は今は無い。戻ってきたらゲーム一覧の「参加中のゲーム」で自分の番が分かる。
import { ref, watch, type Ref } from "vue";
import { io, type Socket } from "socket.io-client";
import { API_BASE_URL } from "@/config";

/** サーバーが送る通知（apps/backend/asyncPlay/turnNotifier.ts の TurnNotice と同じ形） */
export interface TurnNotice {
  kind: "turn" | "finished";
  gameId: string;
  gameType: string;
  userId: string;
  deadline?: number;
}

export type NotificationPermissionState = "default" | "granted" | "denied" | "unsupported";

const hasNotificationApi = () => typeof window !== "undefined" && "Notification" in window;

/** 画面に出す通知（最新の 1 件） */
export const latestNotice = ref<TurnNotice | null>(null);
/** 届いた通知の数（同じ通知が続いても画面のバーを出し直すため） */
export const noticeCount = ref(0);
export const notificationPermission = ref<NotificationPermissionState>(
  hasNotificationApi() ? Notification.permission : "unsupported",
);

let socket: Socket | null = null;
let currentToken: string | null = null;
const listeners = new Set<(notice: TurnNotice) => void>();

/** 通知を受け取る（テスト・画面の再読込用）。戻り値で外せる */
export function onTurnNotice(listener: (notice: TurnNotice) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** OS の通知の許可を求める（ボタンを押したときだけ呼ぶ。ブラウザはユーザー操作なしの要求を拒む） */
export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (!hasNotificationApi()) return "unsupported";
  notificationPermission.value = await Notification.requestPermission();
  return notificationPermission.value;
}

export interface TurnNotificationOptions {
  /** 今開いている対局（その対局の通知は画面に出さない） */
  currentGameId: Ref<string | null>;
  /** 文言（ゲーム名を入れた通知の見出し） */
  titleOf: (notice: TurnNotice) => string;
  /** OS の通知をクリックしたとき（その対局を開く） */
  open: (notice: TurnNotice) => void;
}

/** 届いた通知の扱い（ソケットから・テストから共通） */
export function handleTurnNotice(notice: TurnNotice, options: TurnNotificationOptions): void {
  for (const listener of listeners) listener(notice);
  const viewing = options.currentGameId.value === notice.gameId;
  if (!viewing) {
    latestNotice.value = notice;
    noticeCount.value += 1;
  }
  // 対局を開いていても、アプリが裏にあれば OS の通知で知らせる
  const hidden = typeof document !== "undefined" && document.hidden;
  if (notificationPermission.value === "granted" && (hidden || !viewing) && hasNotificationApi()) {
    try {
      const n = new Notification(options.titleOf(notice), { tag: `uge-${notice.gameId}` });
      n.onclick = () => {
        window.focus();
        options.open(notice);
        n.close();
      };
    } catch (err) {
      // 一部の環境（Android の Chrome など）は Notification のコンストラクタを使えない
      console.warn("[TurnNotifications] Failed to show a notification:", err);
    }
  }
}

/**
 * ログイン中のトークンに合わせて通知用のソケットを開閉する（App.vue で 1 回だけ呼ぶ）
 */
export function useTurnNotifications(
  token: Ref<string | null>,
  options: TurnNotificationOptions,
): void {
  const connect = (next: string | null) => {
    if (next === currentToken) return;
    socket?.disconnect();
    socket = null;
    currentToken = next;
    if (!next) return;
    // 対局画面と同じく WebSocket だけで繋ぐ（複数レプリカで polling が別インスタンスに振り分けられないように）
    socket = io(API_BASE_URL, { transports: ["websocket"], auth: { token: next } });
    socket.on("turn-notification", (notice: TurnNotice) => handleTurnNotice(notice, options));
  };
  watch(token, connect, { immediate: true });
}
