/**
 * バックエンド（HTTP API / Socket.IO）の接続先。
 * ビルド時に VITE_API_BASE_URL で上書きする（docker-compose.yml / Dockerfile 参照）。
 * 未指定ならローカル開発用のバックエンドを指す。
 * デスクトップ版のオフラインモードでは、main が起動した手元のサーバー（electron/offlineServer.ts）を
 * preload の electronAPI.apiBaseUrl で受け取り、それを使う。
 */
export const API_BASE_URL: string =
  (typeof window !== "undefined" ? window.electronAPI?.apiBaseUrl : undefined) ||
  import.meta.env.VITE_API_BASE_URL ||
  "http://127.0.0.1:3000";

/** デスクトップ版のオフラインモードか（手元のサーバーだけで遊ぶ） */
export const IS_OFFLINE: boolean =
  typeof window !== "undefined" && window.electronAPI?.offline === true;
