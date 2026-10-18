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
import { networkInterfaces } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { GrpcNetworkClient } from "../network/GrpcNetworkClient";
import { APP_SCHEME, APP_URL, resolveAppRequest } from "./appProtocol";
import {
  ensureJwtSecret,
  LAN_PORT,
  lanUrls,
  offlineServerCommand,
  offlineServerEnv,
  readOfflineSettings,
  startOfflineServer,
  unpackedPath,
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

/** 画面のビルド（Electron が app://bundle で配る。LAN に公開するときは手元のサーバーも配る） */
const distDir = path.resolve(process.env.DIST || path.join(__dirname, "../dist"));

/** 起動時に指定できるモード（メニューで切り替えて起動し直すときは外す） */
const MODE_FLAGS = ["--offline", "--online", "--lan"];

/** オフラインで起動するか: `--offline` / `--online` の指定、無ければ保存した設定（メニューで切り替える） */
function wantsOffline(): boolean {
  if (process.argv.includes("--offline")) return true;
  if (process.argv.includes("--online")) return false;
  return readOfflineSettings(app.getPath("userData")).enabled;
}

/** オフラインモードを LAN に公開するか（`--lan` か保存した設定） */
const wantsLan = (): boolean =>
  process.argv.includes("--lan") || readOfflineSettings(app.getPath("userData")).lan === true;

/**
 * オフラインモードの手元のサーバーを起動する。失敗したら知らせて undefined（オンラインで続ける）。
 * LAN に公開するときは決まったポート（LAN_PORT）で、使われていたら空いているポートで
 */
async function startLocalServer(lan: boolean): Promise<OfflineServer | undefined> {
  const dataDir = app.getPath("userData");
  const cmd = offlineServerCommand(
    app.isPackaged ? process.resourcesPath : undefined,
    path.resolve(__dirname, "../../.."),
  );
  const start = (port?: number) =>
    startOfflineServer(
      cmd,
      offlineServerEnv(
        dataDir,
        ensureJwtSecret(dataDir),
        port === undefined ? undefined : { staticDir: unpackedPath(distDir), port },
      ),
      { log: (line) => console.log(`[offline-server] ${line}`) },
    );
  try {
    if (!lan) return await start();
    return await start(LAN_PORT).catch(() => start(0));
  } catch (err) {
    dialog.showErrorBox(
      isJapanese() ? "オフラインモードを開始できません" : "Cannot start offline mode",
      err instanceof Error ? err.message : String(err),
    );
    return undefined;
  }
}

const isJapanese = () => app.getLocale().startsWith("ja");

/** 設定を保存して起動し直す（起動時に付けたモードの指定は外す） */
function saveAndRelaunch(change: { enabled?: boolean; lan?: boolean }) {
  const dataDir = app.getPath("userData");
  writeOfflineSettings(dataDir, { ...readOfflineSettings(dataDir), ...change });
  app.relaunch({ args: process.argv.slice(1).filter((a) => !MODE_FLAGS.includes(a)) });
  app.quit();
}

/** LAN の接続先（他の PC のブラウザで開く URL）を知らせる */
function showLanAddresses(server: OfflineServer) {
  const ja = isJapanese();
  const urls = lanUrls(networkInterfaces(), server.url);
  const detail = urls.length
    ? urls.join("\n")
    : ja
      ? "LAN のアドレスが見つかりません（ネットワークにつながっているか確かめてください）"
      : "No LAN address found (check the network connection).";
  const options = {
    type: "info" as const,
    title: ja ? "LAN に公開しています" : "Shared on your LAN",
    message: ja
      ? "同じネットワークの PC やスマートフォンのブラウザで、次のアドレスを開くと参加できます。"
      : "Open this address in a browser on another PC or phone on the same network to join.",
    detail: [
      detail,
      "",
      ja
        ? "同じネットワークの誰でも参加できます。カフェなどの共有の Wi-Fi では公開しないでください。"
        : "Anyone on the same network can join. Do not share on public Wi-Fi.",
    ].join("\n"),
  };
  if (mainWindow) void dialog.showMessageBox(mainWindow, options);
  else void dialog.showMessageBox(options);
}

/** メニューに「モード」を足す（オフラインモード・LAN に公開）。切り替えると保存してアプリを起動し直す */
function installModeMenu(server: OfflineServer | null, lan: boolean) {
  const menu = Menu.getApplicationMenu() ?? new Menu();
  const ja = isJapanese();
  menu.append(
    new MenuItem({
      label: ja ? "モード" : "Mode",
      submenu: [
        {
          label: ja ? "オフラインモード（手元のサーバーで遊ぶ）" : "Offline mode (local server)",
          type: "checkbox",
          checked: !!server,
          click: (item) => saveAndRelaunch({ enabled: item.checked }),
        },
        {
          label: ja ? "LAN に公開（他の PC から参加できる）" : "Share on LAN (others can join)",
          type: "checkbox",
          checked: !!server && lan,
          enabled: !!server,
          click: (item) => saveAndRelaunch({ lan: item.checked }),
        },
        {
          label: ja ? "LAN の接続先を表示" : "Show LAN address",
          enabled: !!server && lan,
          click: () => server && showLanAddresses(server),
        },
      ],
    }),
  );
  Menu.setApplicationMenu(menu);
}
// Renderer 側でゲームごとの型に解釈するので、ここでは共通の基底型で扱う
let grpcClient: GrpcNetworkClient<BaseGameState, BaseGameAction> | null = null;

/**
 * @param apiBaseUrl オフラインモードの手元のサーバー（無ければビルド時の接続先 VITE_API_BASE_URL）
 * @param lanUrls LAN に公開しているときの、他の PC から開く URL（画面のバーに出す）
 */
function createWindow(apiBaseUrl?: string, lanUrls: string[] = []) {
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
            additionalArguments: [
              `--uge-api-base-url=${apiBaseUrl}`,
              ...(lanUrls.length ? [`--uge-lan-urls=${lanUrls.join(",")}`] : []),
            ],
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
  const lan = offline && wantsLan();
  if (offline) offlineServer = (await startLocalServer(lan)) ?? null;
  if (!process.env.VITE_DEV_SERVER_URL) {
    serveDist(distDir);
    if (offlineServer) serveDist(distDir, session.fromPartition(OFFLINE_PARTITION));
  }
  installModeMenu(offlineServer, lan);
  const lanAddresses = offlineServer && lan ? lanUrls(networkInterfaces(), offlineServer.url) : [];
  createWindow(offlineServer?.url, lanAddresses);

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
    if (BrowserWindow.getAllWindows().length === 0) createWindow(offlineServer?.url, lanAddresses);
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
