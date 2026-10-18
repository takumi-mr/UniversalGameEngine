/** 実行時の設定（public/runtime-config.js。LAN に公開したオフラインモードでは、ホストのサーバーが返す） */
interface RuntimeConfig {
  apiBaseUrl?: string;
  lan?: boolean;
}

const runtimeConfig = (): RuntimeConfig | undefined =>
  (globalThis as { __UGE_RUNTIME_CONFIG__?: RuntimeConfig }).__UGE_RUNTIME_CONFIG__;

const electronApi = () => (typeof window !== "undefined" ? window.electronAPI : undefined);

/**
 * バックエンド（HTTP API / Socket.IO）の接続先。
 * ビルド時に VITE_API_BASE_URL で上書きする（docker-compose.yml / Dockerfile 参照）。
 * 未指定ならローカル開発用のバックエンドを指す。
 * 実行時に決まる接続先がビルド時の値より優先する:
 * - デスクトップ版のオフラインモード: main が起動した手元のサーバー（electron/offlineServer.ts）を preload の electronAPI.apiBaseUrl で
 * - LAN に公開したホストを他の PC のブラウザで開いたとき: ホストが返す runtime-config.js（このページのオリジン）
 */
export const API_BASE_URL: string =
  electronApi()?.apiBaseUrl ||
  runtimeConfig()?.apiBaseUrl ||
  import.meta.env.VITE_API_BASE_URL ||
  "http://127.0.0.1:3000";

/**
 * 手元のサーバー（オフラインモード）で遊んでいるか。デスクトップ版のオフラインモードと、LAN のホストに
 * ブラウザでつないだとき。サーバーはアカウントを保存しない（閉じると消える）ので、ログインはゲストで始める
 */
export const IS_OFFLINE: boolean = electronApi()?.offline === true || runtimeConfig()?.lan === true;

/** LAN に公開したホストの画面で、他の PC から開く URL（ホストのデスクトップ版だけ。それ以外は空） */
export const LAN_URLS: readonly string[] = electronApi()?.lanUrls ?? [];

/** LAN のホストにブラウザでつないでいるか（ホストが返す runtime-config.js） */
export const IS_LAN_CLIENT: boolean = runtimeConfig()?.lan === true;
