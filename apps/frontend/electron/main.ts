// electron/main.ts
import { app, BrowserWindow, ipcMain, net, protocol } from "electron";
import { statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { GrpcNetworkClient } from "../network/GrpcNetworkClient";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";

// ESM環境で __dirname を使えるようにする
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// 本番ビルドの画面（dist/）は file:// ではなく app://bundle/ で配る。file:// だとパスが index.html のファイルパスになり
// ルーター（history モード）がどのルートにも当たらず、`/sounds/...` `/assets/...` のようなルート絶対パスの
// 静的ファイル（SDK の契約）も file:///C:/sounds/... を指してしまう
const APP_SCHEME = "app";
const APP_URL = `${APP_SCHEME}://bundle/`;
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

const isFile = (file: string) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/** app://bundle/<path> → dist/<path>。無いパスは、拡張子があれば 404、無ければ SPA のルートとして index.html */
function serveDist(distDir: string) {
  protocol.handle(APP_SCHEME, (request) => {
    const { pathname } = new URL(request.url);
    const file = path.join(distDir, decodeURIComponent(pathname));
    if (file.startsWith(distDir + path.sep) && isFile(file)) {
      return net.fetch(pathToFileURL(file).toString());
    }
    if (path.extname(pathname)) return new Response("Not Found", { status: 404 });
    return net.fetch(pathToFileURL(path.join(distDir, "index.html")).toString());
  });
}

let mainWindow: BrowserWindow | null = null;
// Renderer 側でゲームごとの型に解釈するので、ここでは共通の基底型で扱う
let grpcClient: GrpcNetworkClient<BaseGameState, BaseGameAction> | null = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, "preload.mjs"), // Viteのビルド設定によっては preload.js になります
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Viteの開発サーバーURLがある場合（開発モード）
  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
    mainWindow.webContents.openDevTools();
  } else {
    // 本番ビルドモード
    mainWindow.loadURL(APP_URL);
  }
}

app.whenReady().then(() => {
  if (!process.env.VITE_DEV_SERVER_URL) {
    serveDist(path.resolve(process.env.DIST || path.join(__dirname, "../dist")));
  }
  createWindow();

  // gRPCクライアントの初期化 (URLやトークンはログイン機能実装後に動的に渡すことも可能です)
  grpcClient = new GrpcNetworkClient("localhost:50051");

  // --- サーバーからの受信イベントを Renderer (Vue) へ転送 ---
  grpcClient.onStateUpdate = (state) => {
    mainWindow?.webContents.send("grpc:stateUpdate", state);
  };
  grpcClient.onMetadataUpdate = (metadata) => {
    mainWindow?.webContents.send("grpc:metadataUpdate", metadata);
  };
  grpcClient.onChatMessage = (chat) => {
    mainWindow?.webContents.send("grpc:chatMessage", chat);
  };
  grpcClient.onError = (error) => {
    mainWindow?.webContents.send("grpc:error", error);
  };

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// --- Renderer (Vue) からの要求を受け取って gRPC サーバーへ送信 ---
ipcMain.handle("grpc:createGame", async (_event, options) => {
  return await grpcClient?.createGame(options);
});

ipcMain.handle("grpc:connect", async (_event, gameId, options) => {
  return await grpcClient?.connect(gameId, options);
});

ipcMain.handle("grpc:disconnect", () => {
  grpcClient?.disconnect();
});

ipcMain.handle("grpc:sendAction", (_event, action) => {
  grpcClient?.sendAction(action);
});

ipcMain.handle("grpc:sendChat", (_event, message, channel, recipientId) => {
  grpcClient?.sendChat(message, channel, recipientId);
});
