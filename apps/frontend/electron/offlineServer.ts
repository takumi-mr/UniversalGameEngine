// electron/offlineServer.ts
//
// オフラインモード: デスクトップ版がゲームサーバーを子プロセス（サイドカー）として起動し、手元だけで遊ぶ。
// サーバーは apps/backend をそのまま使う（IN_MEMORY_STORE で Redis / MongoDB なし、127.0.0.1 だけで待ち受け、gRPC なし）。
// パッケージ版は 1 つの実行ファイルにまとめたもの（apps/backend/scripts/buildSidecar.ts → extraResources の sidecar/）、
// 開発中（vite の dev）は bun で apps/backend/server.ts を直接動かす。
// Electron に依存しない部分（起動・ポートの読み取り・設定の保存）をここに置き、単体テストする（offlineServer.test.ts）
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { parseTrustedKeys } from "@engine/sdk/extension/signature";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { NetworkInterfaceInfo } from "node:os";
import path from "node:path";

/** サーバーが待ち受けを始めたときに出す行（apps/backend/server.ts）。PORT=0 で選ばれたポートをここから読む */
const READY_LINE = /Realtime Engine Platform running on port (\d+)/;

export interface OfflineServerCommand {
  command: string;
  args: string[];
  cwd?: string;
}

export interface OfflineServer {
  /** HTTP API / Socket.io の接続先（http://127.0.0.1:<port>） */
  url: string;
  stop(): void;
}

/** サイドカーの実行ファイルの名前（buildSidecar.ts の出力と揃える） */
export const sidecarFileName = (platform: NodeJS.Platform = process.platform): string =>
  platform === "win32" ? "uge-server.exe" : "uge-server";

/**
 * 起動するコマンド。パッケージ版は同梱の実行ファイル、開発中はリポジトリの server.ts を bun で
 * @param resourcesPath パッケージ版の process.resourcesPath（開発中は undefined）
 * @param repoDir 開発中のリポジトリのルート
 */
export function offlineServerCommand(
  resourcesPath: string | undefined,
  repoDir: string,
): OfflineServerCommand {
  if (resourcesPath) {
    return { command: path.join(resourcesPath, "sidecar", sidecarFileName()), args: [] };
  }
  return { command: "bun", args: ["run", "apps/backend/server.ts"], cwd: repoDir };
}

/** LAN に公開するときに待ち受けるポート（使われていたら空いているポートにする）。URL を覚えやすいように固定 */
export const LAN_PORT = 47100;

/** LAN に公開するとき: 画面（dist）もサーバーが配る（他の PC はブラウザで開くだけ） */
export interface LanOptions {
  /** 画面のビルド（dist/）。パッケージ版は app.asar.unpacked の中（サーバーは別プロセスで asar を読めない） */
  staticDir: string;
  port: number;
}

export interface OfflineServerOptions {
  /** LAN に公開する（全インターフェイスで待ち受けて画面も配る） */
  lan?: LanOptions;
  /** このアプリの持ち主（ホスト）のローカルアカウント。管理者にする（拡張機能のインストール） */
  adminUser?: string;
  /** 拡張機能に署名した鍵のうち信頼するもの（`名前:base64`） */
  trustedKeys?: readonly string[];
}

/**
 * サーバーに渡す環境変数。データの置き場所（拡張機能）は userData の下、JWT の鍵は保存したもの
 * （再起動してもゲストのログインが続くように。ゲストのトークンはサーバーに記録を持たない）。
 * 既定はこの PC だけ（127.0.0.1・空いているポート）、lan を渡すと全インターフェイスで待ち受けて画面も配る。
 * 管理画面から入れた拡張機能は EXTENSIONS_STORE_DIR に、監査ログは AUDIT_LOG_DIR に残す（再起動しても消えない）
 */
export function offlineServerEnv(
  dataDir: string,
  jwtSecret: string,
  options: OfflineServerOptions = {},
): Record<string, string> {
  const { lan, adminUser, trustedKeys = [] } = options;
  return {
    IN_MEMORY_STORE: "true",
    HOST: lan ? "0.0.0.0" : "127.0.0.1",
    PORT: lan ? String(lan.port) : "0",
    ...(lan ? { STATIC_DIR: lan.staticDir } : {}),
    GRPC_ENABLED: "false",
    // 標準入力（startOfflineServer がつなぐ）が閉じたら終わる。アプリが強制終了してもサーバーが残らないように
    EXIT_ON_STDIN_CLOSE: "true",
    JWT_SECRET: jwtSecret,
    EXTENSIONS_DIR: path.join(dataDir, "extensions"),
    EXTENSIONS_STORE_DIR: path.join(dataDir, "extension-store"),
    AUDIT_LOG_DIR: path.join(dataDir, "audit-log"),
    EXTENSIONS_CACHE_DIR: path.join(dataDir, "extensions-cache"),
    ...(adminUser ? { ADMIN_USERS: adminUser } : {}),
    ...(trustedKeys.length ? { EXTENSION_TRUSTED_KEYS: trustedKeys.join(",") } : {}),
  };
}

/** サーバーの内部の ID と重なる名前（apps/backend/auth/password.ts の予約語と同じ考え） */
const RESERVED_NAME = /^(spectator|anonymous|guest|bot_)/i;

/**
 * ホストのローカルアカウントの名前。OS のユーザー名から使える文字（英数字と _、3〜20 文字）だけを取り、
 * 使えなければ "host"
 */
export function localAdminName(osUserName: string): string {
  const name = osUserName.replace(/[^A-Za-z0-9_]/g, "").slice(0, 20);
  return name.length >= 3 && !RESERVED_NAME.test(name) ? name : "host";
}

export interface LocalSession {
  userId: string;
  token: string;
}

/**
 * 起動した手元のサーバーにホストのアカウントを作り、ログインしたトークンを返す（ホストはログインしなくてよい）。
 * サーバーはインメモリなので起動のたびに作る。パスワードは使い捨て（誰にも見せない）
 */
export async function createLocalSession(
  serverUrl: string,
  username: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LocalSession> {
  const res = await fetchImpl(`${serverUrl}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: randomBytes(24).toString("base64url") }),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: unknown; userId?: unknown };
  if (!res.ok || typeof body.token !== "string" || typeof body.userId !== "string") {
    throw new Error(`cannot create the local account ${username} (${res.status})`);
  }
  return { userId: body.userId, token: body.token };
}

/** オフラインモードの設定（userData/offline.json）。JWT の鍵は初めて使うときに作って残す */
interface OfflineSettings {
  enabled: boolean;
  /** LAN に公開する（他の PC から参加できる）。オフラインモードのときだけ効く */
  lan?: boolean;
  jwtSecret?: string;
  /** 利用者が足した、拡張機能に署名した鍵のうち信頼するもの（`名前:base64`。管理画面から足す） */
  trustedKeys?: string[];
}

const settingsFile = (dataDir: string) => path.join(dataDir, "offline.json");

export function readOfflineSettings(dataDir: string): OfflineSettings {
  try {
    const raw: unknown = JSON.parse(readFileSync(settingsFile(dataDir), "utf8"));
    if (typeof raw !== "object" || raw === null) return { enabled: false };
    const r = raw as Record<string, unknown>;
    return {
      enabled: r.enabled === true,
      ...(r.lan === true ? { lan: true } : {}),
      ...(Array.isArray(r.trustedKeys)
        ? { trustedKeys: r.trustedKeys.filter((k): k is string => typeof k === "string") }
        : {}),
      ...(typeof r.jwtSecret === "string" && r.jwtSecret.length >= 32
        ? { jwtSecret: r.jwtSecret }
        : {}),
    };
  } catch {
    return { enabled: false };
  }
}

export function writeOfflineSettings(dataDir: string, settings: OfflineSettings): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(settingsFile(dataDir), JSON.stringify(settings, null, 2), { mode: 0o600 });
}

/** 保存した JWT の鍵（無ければ作って保存する） */
export function ensureJwtSecret(dataDir: string): string {
  const settings = readOfflineSettings(dataDir);
  if (settings.jwtSecret) return settings.jwtSecret;
  const jwtSecret = randomBytes(32).toString("base64url");
  writeOfflineSettings(dataDir, { ...settings, jwtSecret });
  return jwtSecret;
}

/**
 * 信頼する鍵を足す（`uge-ext keygen` の出す `名前:base64` か `base64`）。形が正しくなければ例外。
 * 足したら手元のサーバーを起動し直すと効く
 */
export async function addTrustedKey(dataDir: string, key: string): Promise<void> {
  const trimmed = key.trim();
  const parsed = await parseTrustedKeys(trimmed);
  if (parsed.length !== 1) throw new Error("Enter one public key (name:base64)");
  const settings = readOfflineSettings(dataDir);
  const keys = settings.trustedKeys ?? [];
  const known = await parseTrustedKeys(keys.join(","));
  if (known.some((k) => k.keyId === parsed[0]!.keyId)) return;
  writeOfflineSettings(dataDir, { ...settings, trustedKeys: [...keys, trimmed] });
}

/**
 * サーバーを起動し、待ち受けを始めるまで待つ。起動に失敗した・時間内に始まらなければ reject（子プロセスは止める）
 * @param log サーバーの出力（main のコンソールに流す）
 */
export function startOfflineServer(
  cmd: OfflineServerCommand,
  env: Record<string, string>,
  options: { timeoutMs?: number; log?: (line: string) => void } = {},
): Promise<OfflineServer> {
  const { timeoutMs = 30_000, log = () => {} } = options;
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(cmd.command, cmd.args, {
        cwd: cmd.cwd,
        env: { ...process.env, ...env },
        // 標準入力は開けたままにする（閉じるとサーバーが終わる。EXIT_ON_STDIN_CLOSE）
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    let settled = false;
    let tail = "";
    const stop = () => {
      if (child.exitCode === null && !child.killed) child.kill();
    };
    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stop();
      reject(new Error(`${reason}\n${tail}`));
    };
    const timer = setTimeout(
      () => fail(`offline server did not start in ${timeoutMs}ms`),
      timeoutMs,
    );

    let buffered = "";
    const onData = (chunk: Buffer) => {
      const text = chunk.toString();
      tail = (tail + text).slice(-4000);
      buffered += text;
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        log(line);
        const ready = READY_LINE.exec(line);
        if (ready && !settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ url: `http://127.0.0.1:${ready[1]}`, stop });
        }
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("error", (err) => fail(`cannot start offline server: ${err.message}`));
    child.on("exit", (code) => fail(`offline server exited (${code})`));
  });
}

/**
 * 他の PC から開く URL（この PC の LAN の IPv4 アドレスごと）。loopback・リンクローカル（169.254.x.x）は除く
 * @param interfaces os.networkInterfaces() の結果
 */
export function lanUrls(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
  serverUrl: string,
): string[] {
  const { port } = new URL(serverUrl);
  return Object.values(interfaces)
    .flatMap((list) => list ?? [])
    .filter((i) => i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254."))
    .map((i) => `http://${i.address}:${port}/`);
}

/** パッケージ版の app.asar の中のパスを、asarUnpack で外に出した app.asar.unpacked の中のパスにする */
export const unpackedPath = (file: string): string =>
  file.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
