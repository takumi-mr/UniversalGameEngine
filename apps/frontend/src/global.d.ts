// src/global.d.ts
import type {
  GameCreateOptions,
  GameMetadata,
  ChatMessage,
} from "@engine/shared/network/INetworkClient";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";

/** オフラインモードで信頼する鍵（electron/main.ts の offline:trusted-keys） */
export interface TrustedKeyInfo {
  name: string;
  keyId: string;
  /** builtin: アプリに組み込んだもの / user: 利用者が足したもの */
  source: "builtin" | "user";
}

/** electron/preload.ts が contextBridge で公開する API（型はそちらと揃える） */
export interface ElectronAPI {
  /** オフラインモードの手元のサーバー（electron/offlineServer.ts）。オンラインなら undefined */
  apiBaseUrl?: string;
  offline: boolean;
  /** LAN に公開しているときの、他の PC から開く URL（公開していなければ空） */
  lanUrls: string[];
  /** オフラインモードのホストのログイン（ローカルの管理者アカウント。ログイン画面を出さない） */
  localSession?: { userId: string; token: string };
  /** オフラインモードで信頼する、拡張機能に署名した鍵（組み込み・利用者が足したもの） */
  listTrustedKeys: () => Promise<TrustedKeyInfo[]>;
  /** 信頼する鍵を足す（成功するとアプリが起動し直す） */
  addTrustedKey: (key: string) => Promise<{ ok: boolean; error?: string }>;

  createGame: (options?: GameCreateOptions) => Promise<string>;
  connect: (gameId: string, options?: { asSpectator?: boolean }) => Promise<void>;
  disconnect: () => Promise<void>;
  sendAction: (action: BaseGameAction) => Promise<void>;
  sendChat: (message: string, channel: string, recipientId?: string) => Promise<void>;

  onStateUpdate: (callback: (state: BaseGameState) => void) => void;
  onMetadataUpdate: (callback: (metadata: GameMetadata) => void) => void;
  onChatMessage: (callback: (chat: ChatMessage) => void) => void;
  onError: (callback: (error: string) => void) => void;
  removeAllListeners: () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
