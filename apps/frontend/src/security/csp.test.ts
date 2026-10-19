import { describe, expect, it } from "vitest";
import { boardFrameContentSecurityPolicy, contentSecurityPolicy } from "@/security/csp";

const directives = (policy: string) =>
  Object.fromEntries(
    policy.split("; ").map((d) => {
      const [name, ...sources] = d.split(" ");
      return [name!, sources];
    }),
  );

describe("contentSecurityPolicy", () => {
  it("API のサーバー（HTTP と WebSocket）とこのページだけに通信させ、eval とインラインのスクリプトを許さない", () => {
    const csp = directives(contentSecurityPolicy("http://127.0.0.1:3123"));
    expect(csp["connect-src"]).toEqual([
      "'self'",
      "blob:",
      "data:",
      "http://127.0.0.1:3123",
      "ws://127.0.0.1:3123",
    ]);
    // WebAssembly（拡張機能のサンドボックス）のコンパイルだけを許す
    expect(csp["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'", "http://127.0.0.1:3123"]);
    expect(csp["img-src"]).toEqual(["'self'", "data:", "blob:", "http://127.0.0.1:3123"]);
    expect(Object.values(csp).flat()).not.toContain("'unsafe-eval'");
    expect(csp["script-src"]).not.toContain("'unsafe-inline'");
    expect(csp["object-src"]).toEqual(["'none'"]);
    // 埋め込めるのは盤面の iframe（同じ場所の board-frame.html）だけ
    expect(csp["frame-src"]).toEqual(["'self'"]);
  });

  it("https の API は wss、パスは落としてオリジンだけにする", () => {
    const csp = directives(contentSecurityPolicy("https://api.example.com/base/"));
    expect(csp["connect-src"]).toEqual([
      "'self'",
      "blob:",
      "data:",
      "https://api.example.com",
      "wss://api.example.com",
    ]);
  });

  it("API が相対（同じオリジン）なら 'self' だけ", () => {
    const csp = directives(contentSecurityPolicy("/api"));
    expect(csp["connect-src"]).toEqual(["'self'", "blob:", "data:"]);
    expect(csp["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  });

  it("Electron のビルドは手元のサーバー（オフラインモード、127.0.0.1 の任意のポート）も許す", () => {
    const csp = directives(contentSecurityPolicy("https://api.example.com", { localServer: true }));
    expect(csp["connect-src"]).toEqual([
      "'self'",
      "blob:",
      "data:",
      "https://api.example.com",
      "http://127.0.0.1:*",
      "wss://api.example.com",
      "ws://127.0.0.1:*",
    ]);
    expect(csp["script-src"]).toEqual([
      "'self'",
      "'wasm-unsafe-eval'",
      "https://api.example.com",
      "http://127.0.0.1:*",
    ]);
  });
});

describe("boardFrameContentSecurityPolicy", () => {
  it("盤面の iframe は自分と API のサーバーからだけ読み、そこにだけ通信する。WebSocket・eval・WASM・フォームは許さない", () => {
    const csp = directives(boardFrameContentSecurityPolicy("https://api.example.com"));
    expect(csp["default-src"]).toEqual(["'none'"]);
    expect(csp["script-src"]).toEqual(["'self'", "https://api.example.com"]);
    expect(csp["connect-src"]).toEqual(["'self'", "blob:", "data:", "https://api.example.com"]);
    const all = Object.values(csp).flat();
    expect(all).not.toContain("'unsafe-eval'");
    expect(all).not.toContain("'wasm-unsafe-eval'");
    expect(all.some((s) => s.startsWith("ws"))).toBe(false);
    expect(csp["frame-src"]).toEqual(["'none'"]);
    expect(csp["form-action"]).toEqual(["'none'"]);
  });
});
