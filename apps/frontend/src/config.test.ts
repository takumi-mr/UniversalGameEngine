import { afterEach, describe, expect, it, vi } from "vitest";
import type { ElectronAPI } from "@/global";

// config.ts は読み込んだ時点で値を決めるので、条件を整えてから読み込み直す
async function loadConfig(setup: { electron?: Partial<ElectronAPI>; runtime?: unknown }) {
  vi.resetModules();
  window.electronAPI = setup.electron as ElectronAPI | undefined;
  (globalThis as { __UGE_RUNTIME_CONFIG__?: unknown }).__UGE_RUNTIME_CONFIG__ = setup.runtime;
  return import("@/config");
}

afterEach(() => {
  window.electronAPI = undefined;
  delete (globalThis as { __UGE_RUNTIME_CONFIG__?: unknown }).__UGE_RUNTIME_CONFIG__;
});

describe("接続先（API_BASE_URL）とオフラインモード", () => {
  it("普段はビルド時の接続先で、オフラインではない", async () => {
    const config = await loadConfig({});
    expect(config.API_BASE_URL).toBe(import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:3000");
    expect(config.IS_OFFLINE).toBe(false);
    expect(config.IS_LAN_CLIENT).toBe(false);
    expect(config.LAN_URLS).toEqual([]);
  });

  it("デスクトップ版のオフラインモードは、main が起動した手元のサーバーにつなぐ", async () => {
    const config = await loadConfig({
      electron: {
        apiBaseUrl: "http://127.0.0.1:47100",
        offline: true,
        lanUrls: ["http://192.168.1.20:47100/"],
      },
    });
    expect(config.API_BASE_URL).toBe("http://127.0.0.1:47100");
    expect(config.IS_OFFLINE).toBe(true);
    expect(config.LAN_URLS).toEqual(["http://192.168.1.20:47100/"]);
  });

  it("LAN のホストをブラウザで開いたときは、ホストが返す設定（このページのオリジン）につなぐ", async () => {
    const config = await loadConfig({
      runtime: { apiBaseUrl: "http://192.168.1.20:47100", lan: true },
    });
    expect(config.API_BASE_URL).toBe("http://192.168.1.20:47100");
    expect(config.IS_OFFLINE).toBe(true);
    expect(config.IS_LAN_CLIENT).toBe(true);
    expect(config.LAN_URLS).toEqual([]);
  });
});
