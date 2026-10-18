// electron/main.ts
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  MenuItem,
  net,
  protocol,
  session,
  type Session,
} from "electron";
import { statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { GrpcNetworkClient } from "../network/GrpcNetworkClient";
import { APP_SCHEME, APP_URL, resolveAppRequest } from "./appProtocol";
import {
  ensureJwtSecret,
  offlineServerCommand,
  offlineServerEnv,
  readOfflineSettings,
  startOfflineServer,
  writeOfflineSettings,
  type OfflineServer,
} from "./offlineServer";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";

// ESM環境で __dirname を使えるようにする
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// 本番ビルドの画面は app://bundle/ で配る（理由は appProtocol.ts）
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

function serveDist(distDir: string, target: Session = session.defaultSession) {
  target.protocol.handle(APP_SCHEME, (request) => {
    const target = resolveAppRequest(distDir, request.url, isFile);
    if ("notFound" in target) return new Response("Not Found", { status: 404 });
    return net.fetch(pathToFileURL(target.file).toString());
  });
}

let mainWindow: BrowserWindow | null = null;
let offlineServer: OfflineServer | null = null;

/**
 * オフラインモードの画面のセッション。localStorage（ログイン状態）をオンラインと分ける
 * （画面のオリジンはどちらも app://bundle なので、同じセッションだとオンラインのトークンを手元のサーバーに送ってしまう）
 */
const OFFLINE_PARTITION = "persist:offline";

/** オフラインで起動するか: `--offline` / `--online` の指定、無ければ保存した設定（メニューで切り替える） */
function wantsOffline(): boolean {
  if (process.argv.includes("--offline")) return true;
  if (process.argv.includes("--online")) return false;
  return readOfflineSettings(app.getPath("userData")).enabled;
}

/** オフラインモードの手元のサーバーを起動する。失敗したら知らせて undefined（オンラインで続ける） */
async function startLocalServer(): Promise<OfflineServer | undefined> {
  const dataDir = app.getPath("userData");
  const cmd = offlineServerCommand(
    app.isPackaged ? process.resourcesPath : undefined,
    path.resolve(__dirname, "../../.."),
  );
  try {
    return await startOfflineServer(cmd, offlineServerEnv(dataDir, ensureJwtSecret(dataDir)), {
      log: (line) => console.log(`[offline-server] ${line}`),
    });
  } catch (err) {
    dialog.showErrorBox(
      isJapanese() ? "オフラインモードを開始できません" : "Cannot start offline mode",
      err instanceof Error ? err.message : String(err),
    );
    return undefined;
  }
}

const isJapanese = () => app.getLocale().startsWith("ja");

/** メニューに「オフラインモード」を足す。切り替えると保存してアプリを起動し直す */
function installModeMenu(offline: boolean) {
  const menu = Menu.getApplicationMenu() ?? new Menu();
  const ja = isJapanese();
  menu.append(
    new MenuItem({
      label: ja ? "モード" : "Mode",
      submenu: [
        {
          label: ja ? "オフラインモード（この PC だけで遊ぶ）" : "Offline mode (play on this PC)",
          type: "checkbox",
          checked: offline,
          click: (item) => {
            const dataDir = app.getPath("userData");
            writeOfflineSettings(dataDir, {
              ...readOfflineSettings(dataDir),
              enabled: item.checked,
            });
            app.relaunch({
              args: process.argv.slice(1).filter((a) => a !== "--offline" && a !== "--online"),
            });
            app.quit();
          },
        },
      ],
    }),
  );
  Menu.setApplicationMenu(menu);
}
// Renderer 側でゲームごとの型に解釈するので、ここでは共通の基底型で扱う
let grpcClient: GrpcNetworkClient<BaseGameState, BaseGameAction> | null = null;

/** @param apiBaseUrl オフラインモードの手元のサーバー（無ければビルド時の接続先 VITE_API_BASE_URL） */
function createWindow(apiBaseUrl?: string) {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, "preload.mjs"), // Viteのビルド設定によっては preload.js になります
      contextIsolation: true,
      nodeIntegration: false,
      ...(apiBaseUrl
        ? {
            partition: OFFLINE_PARTITION,
            // preload が electronAPI.apiBaseUrl として画面に渡す（src/config.ts）
            additionalArguments: [`--uge-api-base-url=${apiBaseUrl}`],
          }
        : {}),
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

app.whenReady().then(async () => {
  const offline = wantsOffline();
  if (offline) offlineServer = (await startLocalServer()) ?? null;
  if (!process.env.VITE_DEV_SERVER_URL) {
    const distDir = path.resolve(process.env.DIST || path.join(__dirname, "../dist"));
    serveDist(distDir);
    if (offlineServer) serveDist(distDir, session.fromPartition(OFFLINE_PARTITION));
  }
  installModeMenu(!!offlineServer);
  createWindow(offlineServer?.url);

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
    if (BrowserWindow.getAllWindows().length === 0) createWindow(offlineServer?.url);
  });
});

// 手元のサーバーはアプリと一緒に止める
app.on("will-quit", () => {
  offlineServer?.stop();
  offlineServer = null;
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
