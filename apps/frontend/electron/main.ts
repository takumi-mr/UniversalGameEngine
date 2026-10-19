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
import { networkInterfaces, userInfo } from "node:os";
import { parseTrustedKeys } from "@engine/sdk/extension/signature";
import { advertiseHost, discoverHosts, type Advertisement, type LanHost } from "./lanDiscovery";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { GrpcNetworkClient } from "../network/GrpcNetworkClient";
import { APP_SCHEME, APP_URL, resolveAppRequest } from "./appProtocol";
import {
  addTrustedKey,
  createLocalSession,
  ensureJwtSecret,
  LAN_PORT,
  localAdminName,
  type LocalSession,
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

// データの置き場所（userData）を変える（e2e で毎回まっさらにする・持ち運び用）。ready より前に決める
if (process.env.UGE_USER_DATA_DIR)
  app.setPath("userData", path.resolve(process.env.UGE_USER_DATA_DIR));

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
  target.protocol.handle(APP_SCHEME, async (request) => {
    const target = resolveAppRequest(distDir, request.url, isFile);
    if ("notFound" in target) return new Response("Not Found", { status: 404 });
    const file = await net.fetch(pathToFileURL(target.file).toString());
    // 拡張機能の盤面の iframe（board-frame.html）は sandbox で別オリジン扱いなので、そこから読むスクリプトは
    // CORS の要求（Origin: null）になる。画面のファイルは公開されているものなので、どこからでも読めるようにする
    const headers = new Headers(file.headers);
    headers.set("Access-Control-Allow-Origin", "*");
    return new Response(file.body, { status: file.status, headers });
  });
}

let mainWindow: BrowserWindow | null = null;
let offlineServer: OfflineServer | null = null;
/** LAN に公開しているあいだの mDNS の広告（他の PC のデスクトップ版が「LAN のホストを探す」で見つける） */
let advertisement: Advertisement | null = null;
/** 「LAN のホストを探す」で開いたウィンドウ（同じ URL は 1 つ） */
const lanClientWindows = new Map<string, BrowserWindow>();
/** LAN のホストの画面を開くウィンドウのセッション（このアプリの画面・オフラインの画面と分ける） */
const LAN_CLIENT_PARTITION = "persist:lan-client";

/** オフラインモードのホストのログイン（ローカルの管理者アカウント。画面に渡してログインを省く） */
let localSession: LocalSession | null = null;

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

/** ホストのローカルアカウントの名前（OS のユーザー名から） */
const adminName = (): string => {
  try {
    return localAdminName(userInfo().username);
  } catch {
    return localAdminName("");
  }
};

/**
 * 拡張機能に署名した鍵のうち信頼するもの。アプリに組み込んだもの（ビルド時の UGE_BUILTIN_TRUSTED_KEYS）・
 * 利用者が管理画面から足したもの（offline.json）・起動時の環境変数 UGE_EXTENSION_TRUSTED_KEYS（テスト・手元用）
 */
function trustedKeySources(): { builtin: string[]; user: string[] } {
  const split = (text: string | undefined) =>
    (text ?? "")
      .split(/[\s,]+/)
      .map((k) => k.trim())
      .filter(Boolean);
  return {
    builtin: [
      ...split(process.env.UGE_BUILTIN_TRUSTED_KEYS),
      ...split(process.env.UGE_EXTENSION_TRUSTED_KEYS),
    ],
    user: readOfflineSettings(app.getPath("userData")).trustedKeys ?? [],
  };
}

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
  const keys = trustedKeySources();
  const start = (port?: number) =>
    startOfflineServer(
      cmd,
      offlineServerEnv(dataDir, ensureJwtSecret(dataDir), {
        ...(port === undefined ? {} : { lan: { staticDir: unpackedPath(distDir), port } }),
        adminUser: adminName(),
        trustedKeys: [...keys.builtin, ...keys.user],
      }),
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
        { type: "separator" },
        {
          label: ja ? "LAN のホストを探す…" : "Find LAN hosts…",
          click: () => void findLanHosts(),
        },
      ],
    }),
  );
  Menu.setApplicationMenu(menu);
}
/**
 * LAN のホスト（オフラインモードを LAN に公開した別の PC）を mDNS で探し、選んだものの画面を開く。
 * 自分が LAN に公開していれば、自分は一覧に出さない
 */
async function findLanHosts() {
  const ja = isJapanese();
  const own = offlineServer ? lanUrls(networkInterfaces(), offlineServer.url) : [];
  const hosts = await discoverHosts(3000, { exclude: own });
  const parent = mainWindow ?? undefined;
  if (hosts.length === 0) {
    const options = {
      type: "info" as const,
      title: ja ? "LAN のホスト" : "LAN hosts",
      message: ja ? "LAN のホストが見つかりませんでした。" : "No LAN host was found.",
      detail: ja
        ? "ホストのアプリで「モード → LAN に公開」になっているか、同じネットワークにつながっているかを確かめてください。見つからないときは、ホストの画面に出る URL をブラウザで開いても参加できます。"
        : "Check that the host app has Mode → Share on LAN turned on and that both are on the same network. You can also open the URL shown on the host's screen in a browser.",
    };
    if (parent) await dialog.showMessageBox(parent, options);
    else await dialog.showMessageBox(options);
    return;
  }
  const options = {
    type: "question" as const,
    title: ja ? "LAN のホスト" : "LAN hosts",
    message: ja ? "参加するホストを選んでください。" : "Choose a host to join.",
    detail: hosts.map((h) => `${h.name}  ${h.url}`).join("\n"),
    buttons: [...hosts.map((h) => h.name), ja ? "キャンセル" : "Cancel"],
    cancelId: hosts.length,
  };
  const { response } = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);
  const chosen = hosts[response];
  if (chosen) openLanHostWindow(chosen);
}

/**
 * LAN のホストが配る画面を開く。このアプリの API（preload）は渡さず、セッションも分ける。
 * ホストの外へのページの移動・新しいウィンドウは開かない
 */
function openLanHostWindow(host: LanHost) {
  const existing = lanClientWindows.get(host.url);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return;
  }
  const origin = new URL(host.url).origin;
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: host.name,
    webPreferences: {
      partition: LAN_CLIENT_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  win.on("closed", () => lanClientWindows.delete(host.url));
  lanClientWindows.set(host.url, win);
  void win.loadURL(host.url);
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
              // ホストのログイン（preload が electronAPI.localSession として渡す）
              ...(localSession
                ? [
                    `--uge-local-session=${Buffer.from(JSON.stringify(localSession)).toString("base64url")}`,
                  ]
                : []),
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
  // ホストはローカルの管理者アカウントでログインした状態で始める（拡張機能のインストールもできる）
  if (offlineServer) {
    localSession = await createLocalSession(offlineServer.url, adminName()).catch((err) => {
      console.error("[offline] cannot create the local account:", err);
      return null;
    });
  }
  if (!process.env.VITE_DEV_SERVER_URL) {
    serveDist(distDir);
    if (offlineServer) serveDist(distDir, session.fromPartition(OFFLINE_PARTITION));
  }
  installModeMenu(offlineServer, lan);
  const lanAddresses = offlineServer && lan ? lanUrls(networkInterfaces(), offlineServer.url) : [];
  createWindow(offlineServer?.url, lanAddresses);
  // LAN に公開しているあいだ、他の PC のデスクトップ版から見つけられるように広告する
  if (offlineServer && lan) {
    try {
      advertisement = advertiseHost(
        localSession?.userId ?? adminName(),
        Number(new URL(offlineServer.url).port),
      );
    } catch (err) {
      console.error("[lan] cannot advertise on mDNS:", err);
    }
  }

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
  // 「いなくなった」を知らせる（待たない。届かなくても他の PC の一覧は TTL で消える）
  void advertisement?.stop();
  advertisement = null;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// --- Renderer (Vue) からの要求を受け取って gRPC サーバーへ送信 ---
// --- オフラインモード: 拡張機能に署名した鍵（管理画面から） ---
ipcMain.handle("offline:trusted-keys", async () => {
  const { builtin, user } = trustedKeySources();
  const describe = async (list: string[], source: "builtin" | "user") =>
    (await parseTrustedKeys(list.join(",")).catch(() => [])).map((k) => ({
      name: k.name,
      keyId: k.keyId,
      source,
    }));
  return [...(await describe(builtin, "builtin")), ...(await describe(user, "user"))];
});

// 鍵を足したら、手元のサーバーに読ませるためにアプリを起動し直す
ipcMain.handle("offline:add-trusted-key", async (_event, key: unknown) => {
  if (typeof key !== "string") return { ok: false, error: "Enter a public key" };
  try {
    await addTrustedKey(app.getPath("userData"), key);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  app.relaunch({ args: process.argv.slice(1) });
  app.quit();
  return { ok: true };
});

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
