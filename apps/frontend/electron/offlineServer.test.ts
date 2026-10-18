// @vitest-environment node
// オフラインモードの手元のサーバーの起動（ポートの読み取り・失敗の扱い）と設定の保存
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ensureJwtSecret,
  offlineServerCommand,
  offlineServerEnv,
  readOfflineSettings,
  sidecarFileName,
  startOfflineServer,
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
  });

  it("JWT の鍵は 1 度作ったら同じものを使い、切り替えても消えない（再起動してもゲストのログインが続く）", () => {
    const secret = ensureJwtSecret(dir);
    expect(secret.length).toBeGreaterThanOrEqual(32);
    expect(ensureJwtSecret(dir)).toBe(secret);
    writeOfflineSettings(dir, { ...readOfflineSettings(dir), enabled: true });
    expect(ensureJwtSecret(dir)).toBe(secret);
    expect(JSON.parse(readFileSync(path.join(dir, "offline.json"), "utf8")).enabled).toBe(true);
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
