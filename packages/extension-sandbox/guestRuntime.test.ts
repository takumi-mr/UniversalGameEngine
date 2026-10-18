// ゲスト側のコードをまとめる別のプロセス: 終わらなければ時間の上限で止めて失敗にする（拡張機能の読み込みを止めたままにしない）
import { describe, expect, it } from "bun:test";
import { loadGuestRuntime, runBuildCommand } from "@engine/extension-sandbox/guestRuntime";

describe("runBuildCommand", () => {
  it("終わらないプロセスは時間の上限で止めて例外にする", async () => {
    const started = Date.now();
    let message = "";
    try {
      await runBuildCommand([process.execPath, "-e", "setInterval(() => {}, 1000)"], 300);
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain("did not finish within 300 ms");
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("失敗したプロセスは標準エラーつきで例外にする", async () => {
    let message = "";
    try {
      await runBuildCommand(
        [process.execPath, "-e", "console.error('boom'); process.exit(3)"],
        10_000,
      );
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain("exit 3");
    expect(message).toContain("boom");
  });

  it("ゲスト側のコードをまとめられる", async () => {
    expect((await loadGuestRuntime()).length).toBeGreaterThan(100_000);
  });
});
