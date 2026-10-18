// electron/preload.ts
import { contextBridge, ipcRenderer } from "electron";
import type {
  GameCreateOptions,
  GameMetadata,
  ChatMessage,
} from "@engine/shared/network/INetworkClient";
import type { BaseGameState } from "@engine/sdk";

/** オフラインモードで main が渡す手元のサーバーの URL（main.ts の additionalArguments） */
const API_BASE_URL_ARG = "--uge-api-base-url=";
const argValue = (prefix: string) =>
  process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
const apiBaseUrl = argValue(API_BASE_URL_ARG);
/** LAN に公開しているときの、他の PC から開く URL（カンマ区切り） */
const lanUrls = argValue("--uge-lan-urls=")?.split(",").filter(Boolean) ?? [];
/** オフラインモードのホストのログイン（main がローカルの管理者アカウントで作ったもの） */
const localSession = (() => {
  const encoded = argValue("--uge-local-session=");
  if (!encoded) return undefined;
  try {
    // sandbox の preload には Buffer が無いので atob で読む（base64url → base64）
    const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    const json = new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
    const parsed: unknown = JSON.parse(json);
    const s = parsed as { userId?: unknown; token?: unknown };
    return typeof s.userId === "string" && typeof s.token === "string"
      ? { userId: s.userId, token: s.token }
      : undefined;
  } catch {
    return undefined;
  }
})();

contextBridge.exposeInMainWorld("electronAPI", {
  // オフラインモードの接続先（src/config.ts が VITE_API_BASE_URL より優先する）。オンラインなら undefined
  apiBaseUrl,
  offline: apiBaseUrl !== undefined,
  // LAN に公開しているときの接続先（画面のバーに出す。src/components/OfflineBadge.vue）
  lanUrls,
  localSession,
  // 拡張機能に署名した鍵のうち信頼するもの（管理画面の拡張機能。足すとアプリが起動し直す）
  listTrustedKeys: () => ipcRenderer.invoke("offline:trusted-keys"),
  addTrustedKey: (key: string) => ipcRenderer.invoke("offline:add-trusted-key", key),

  // --- Vue から Main へ送信 (Commands) ---
  createGame: (options: GameCreateOptions) => ipcRenderer.invoke("grpc:createGame", options),
  connect: (gameId: string, options?: { asSpectator?: boolean }) =>
    ipcRenderer.invoke("grpc:connect", gameId, options),
  disconnect: () => ipcRenderer.invoke("grpc:disconnect"),
  sendAction: (action: unknown) => ipcRenderer.invoke("grpc:sendAction", action),
  sendChat: (message: string, channel: string, recipientId?: string) =>
    ipcRenderer.invoke("grpc:sendChat", message, channel, recipientId),

  // --- Main から Vue へ受信 (Events) ---
  onStateUpdate: (callback: (state: BaseGameState) => void) => {
    ipcRenderer.on("grpc:stateUpdate", (_event, state) => callback(state));
  },
  onMetadataUpdate: (callback: (metadata: GameMetadata) => void) => {
    ipcRenderer.on("grpc:metadataUpdate", (_event, metadata) => callback(metadata));
  },
  onChatMessage: (callback: (chat: ChatMessage) => void) => {
    ipcRenderer.on("grpc:chatMessage", (_event, chat) => callback(chat));
  },
  onError: (callback: (error: string) => void) => {
    ipcRenderer.on("grpc:error", (_event, error) => callback(error));
  },

  // コンポーネントのアンマウント時などにリスナーを解除する用
  removeAllListeners: () => {
    ipcRenderer.removeAllListeners("grpc:stateUpdate");
    ipcRenderer.removeAllListeners("grpc:metadataUpdate");
    ipcRenderer.removeAllListeners("grpc:chatMessage");
    ipcRenderer.removeAllListeners("grpc:error");
  },
});
