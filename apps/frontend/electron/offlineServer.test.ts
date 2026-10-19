// @vitest-environment node
// オフラインモードの手元のサーバーの起動（ポートの読み取り・失敗の扱い）と設定の保存
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addTrustedKey,
  createLocalSession,
  ensureJwtSecret,
  localAdminName,
  offlineServerCommand,
  LAN_PORT,
  lanUrls,
  offlineServerEnv,
  readOfflineSettings,
  sidecarFileName,
  startOfflineServer,
  unpackedPath,
  writeOfflineSettings,
} from "./offlineServer";

/** node -e で動く偽のサーバー */
const fakeServer = (script: string) => ({ command: process.execPath, args: ["-e", script] });

describe("startOfflineServer", () => {
  it("サーバーが出す待ち受けの行からポートを読み、URL を返す", async () => {
    const server = await startOfflineServer(
      fakeServer(
        `console.log("noise"); console.log("🚀 Realtime Engine Platform running on port 54321"); setInterval(() => {}, 1000);`,
      ),
      {},
    );
    try {
      expect(server.url).toBe("http://127.0.0.1:54321");
    } finally {
      server.stop();
    }
  });

  it("渡した環境変数がサーバーに届く", async () => {
    const server = await startOfflineServer(
      fakeServer(
        `console.log("Realtime Engine Platform running on port " + process.env.PORT); setInterval(() => {}, 1000);`,
      ),
      { PORT: "40404" },
    );
    server.stop();
    expect(server.url).toBe("http://127.0.0.1:40404");
  });

  it("待ち受ける前に終了したら、出力を付けて失敗にする", async () => {
    await expect(
      startOfflineServer(
        fakeServer(`console.error("JWT_SECRET is not set"); process.exit(1);`),
        {},
      ),
    ).rejects.toThrow(/exited \(1\)[\s\S]*JWT_SECRET is not set/);
  });

  it("時間内に待ち受けを始めなければ失敗にする", async () => {
    await expect(
      startOfflineServer(fakeServer(`setInterval(() => {}, 1000);`), {}, { timeoutMs: 300 }),
    ).rejects.toThrow(/did not start in 300ms/);
  });

  it("実行ファイルが無ければ失敗にする", async () => {
    await expect(
      startOfflineServer({ command: path.join(tmpdir(), "uge-no-such-server"), args: [] }, {}),
    ).rejects.toThrow(/cannot start offline server/);
  });
});

describe("offlineServerCommand / offlineServerEnv", () => {
  it("パッケージ版は同梱のサイドカー、開発中は bun で server.ts", () => {
    expect(offlineServerCommand("/opt/app/resources", "/repo")).toEqual({
      command: path.join("/opt/app/resources", "sidecar", sidecarFileName()),
      args: [],
    });
    expect(offlineServerCommand(undefined, "/repo")).toEqual({
      command: "bun",
      args: ["run", "apps/backend/server.ts"],
      cwd: "/repo",
    });
    expect(sidecarFileName("win32")).toBe("uge-server.exe");
    expect(sidecarFileName("linux")).toBe("uge-server");
  });

  it("インメモリ・この PC だけ・gRPC なしで動かす", () => {
    const env = offlineServerEnv("/data", "secret");
    expect(env).toMatchObject({
      IN_MEMORY_STORE: "true",
      HOST: "127.0.0.1",
      PORT: "0",
      GRPC_ENABLED: "false",
      EXIT_ON_STDIN_CLOSE: "true",
      JWT_SECRET: "secret",
      EXTENSIONS_DIR: path.join("/data", "extensions"),
    });
  });
});

describe("拡張機能・ホストのアカウント", () => {
  it("管理画面から入れた拡張機能はファイルに残し、ホストを管理者に、信頼する鍵を渡す", () => {
    const env = offlineServerEnv("/data", "secret", {
      adminUser: "takumi",
      trustedKeys: ["official:AAAA", "friend:BBBB"],
    });
    expect(env).toMatchObject({
      EXTENSIONS_STORE_DIR: path.join("/data", "extension-store"),
      AUDIT_LOG_DIR: path.join("/data", "audit-log"),
      ADMIN_USERS: "takumi",
      EXTENSION_TRUSTED_KEYS: "official:AAAA,friend:BBBB",
    });
    const bare = offlineServerEnv("/data", "secret");
    expect(bare.ADMIN_USERS).toBeUndefined();
    expect(bare.EXTENSION_TRUSTED_KEYS).toBeUndefined();
  });

  it("ホストのアカウント名は OS のユーザー名から使える文字だけ。使えなければ host", () => {
    expect(localAdminName("takumi")).toBe("takumi");
    expect(localAdminName("Taro Yamada")).toBe("TaroYamada");
    expect(localAdminName("山田")).toBe("host");
    expect(localAdminName("ab")).toBe("host");
    expect(localAdminName("bot_runner")).toBe("host");
    expect(localAdminName("x".repeat(30))).toBe("x".repeat(20));
  });

  it("ホストのアカウントを手元のサーバーに作り、トークンを返す。作れなければ例外", async () => {
    const calls: { url: string; body: { username: string; password: string } }[] = [];
    const ok = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ userId: "takumi", token: "t0k" }), { status: 201 });
    }) as typeof fetch;
    expect(await createLocalSession("http://127.0.0.1:5000", "takumi", ok)).toEqual({
      userId: "takumi",
      token: "t0k",
    });
    expect(calls[0]!.url).toBe("http://127.0.0.1:5000/auth/register");
    expect(calls[0]!.body.password.length).toBeGreaterThanOrEqual(16);

    const taken = (async () =>
      new Response(JSON.stringify({ code: "USERNAME_TAKEN" }), {
        status: 409,
      })) as unknown as typeof fetch;
    await expect(createLocalSession("http://127.0.0.1:5000", "takumi", taken)).rejects.toThrow(
      /cannot create the local account/,
    );
  });
});

describe("LAN に公開", () => {
  it("全インターフェイスで決まったポートを待ち受け、画面も配る", () => {
    const env = offlineServerEnv("/data", "secret", {
      lan: { staticDir: "/app/dist", port: LAN_PORT },
    });
    expect(env).toMatchObject({
      HOST: "0.0.0.0",
      PORT: String(LAN_PORT),
      STATIC_DIR: "/app/dist",
      GRPC_ENABLED: "false",
    });
    expect(offlineServerEnv("/data", "secret").STATIC_DIR).toBeUndefined();
  });

  it("他の PC から開く URL は LAN の IPv4 アドレスだけ（loopback・リンクローカル・IPv6 は除く）", () => {
    const nic = (address: string, family: "IPv4" | "IPv6", internal = false) => ({
      address,
      family,
      internal,
      netmask: "",
      mac: "",
      cidr: null,
      ...(family === "IPv6" ? { scopeid: 0 } : {}),
    });
    const urls = lanUrls(
      {
        lo: [nic("127.0.0.1", "IPv4", true)],
        eth0: [nic("192.168.1.20", "IPv4"), nic("fe80::1", "IPv6")],
        wlan0: [nic("10.0.0.5", "IPv4"), nic("169.254.3.4", "IPv4")],
      } as Parameters<typeof lanUrls>[0],
      "http://127.0.0.1:47100",
    );
    expect(urls).toEqual(["http://192.168.1.20:47100/", "http://10.0.0.5:47100/"]);
  });

  it("app.asar の中のパスは app.asar.unpacked に（サーバーは別プロセスで asar を読めない）", () => {
    expect(unpackedPath("C:\\app\\resources\\app.asar\\dist")).toBe(
      "C:\\app\\resources\\app.asar.unpacked\\dist",
    );
    expect(unpackedPath("/opt/app/resources/app.asar/dist")).toBe(
      "/opt/app/resources/app.asar.unpacked/dist",
    );
    expect(unpackedPath("/repo/apps/frontend/dist")).toBe("/repo/apps/frontend/dist");
  });
});

describe("オフラインモードの設定", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "uge-offline-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("無ければオフにする。切り替えは保存される", () => {
    expect(readOfflineSettings(dir)).toEqual({ enabled: false });
    writeOfflineSettings(dir, { enabled: true });
    expect(readOfflineSettings(dir)).toEqual({ enabled: true });
    writeOfflineSettings(dir, { ...readOfflineSettings(dir), lan: true });
    expect(readOfflineSettings(dir)).toEqual({ enabled: true, lan: true });
  });

  it("JWT の鍵は 1 度作ったら同じものを使い、切り替えても消えない（再起動してもゲストのログインが続く）", () => {
    const secret = ensureJwtSecret(dir);
    expect(secret.length).toBeGreaterThanOrEqual(32);
    expect(ensureJwtSecret(dir)).toBe(secret);
    writeOfflineSettings(dir, { ...readOfflineSettings(dir), enabled: true });
    expect(ensureJwtSecret(dir)).toBe(secret);
    expect(JSON.parse(readFileSync(path.join(dir, "offline.json"), "utf8")).enabled).toBe(true);
  });

  it("信頼する鍵は形を確かめてから足し、同じ鍵は二度足さない", async () => {
    const key = `friend:${Buffer.alloc(32, 7).toString("base64")}`;
    await addTrustedKey(dir, key);
    await addTrustedKey(dir, ` ${key} `);
    expect(readOfflineSettings(dir).trustedKeys).toEqual([key]);
    await expect(addTrustedKey(dir, "friend:not-a-key")).rejects.toThrow();
    await expect(addTrustedKey(dir, "")).rejects.toThrow(/one public key/);
    expect(readOfflineSettings(dir).trustedKeys).toEqual([key]);
  });

  it("壊れたファイルはオフ扱い", () => {
    writeFileSync(path.join(dir, "offline.json"), "{ not json");
    expect(readOfflineSettings(dir)).toEqual({ enabled: false });
    // 短すぎる鍵は使わず、作り直す
    writeFileSync(
      path.join(dir, "offline.json"),
      JSON.stringify({ enabled: true, jwtSecret: "x" }),
    );
    expect(readOfflineSettings(dir)).toEqual({ enabled: true });
    expect(ensureJwtSecret(dir)).not.toBe("x");
  });
});
