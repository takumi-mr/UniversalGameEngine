// apps/frontend/e2e/electronOfflineSmoke.ts
//
// デスクトップ版のオフラインモードのスモークテスト（bun run test:electron:offline）。Node 22.18+ で実行する
// （electronSmoke.ts と同じ理由）。ビルド済みのアプリを `--offline` で起動し、CDP で操作して次を確かめる:
//   1. 同梱のサーバー（resources/sidecar、apps/backend/scripts/buildSidecar.ts）が起動し、ログイン画面が出る。
//      オフラインの案内が出て、ゲストのタブが開いている
//   2. ゲストでログインし、組み込みのゲーム（三目並べ）で AI 対戦の部屋を作り、手を指すと AI（Worker）が指し返す
//   どこかで CSP（src/security/csp.ts。手元のサーバーのポートは起動ごとに決まる）の違反が報告されたら失敗にする
//
// 前提: アプリをビルドしておく（サイドカーも作られる）: bun run build:electron --dir
// バックエンドは起動しない（アプリが自分で起動する）。インターネットにもつながない。
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";

const FRONTEND_DIR = fileURLToPath(new URL("..", import.meta.url));
const CDP_PORT = Number(process.env.UGE_E2E_CDP_PORT ?? "9334");
const OUT_DIR = process.env.UGE_E2E_OUT ?? path.join(FRONTEND_DIR, "e2e-results");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(what: string, fn: () => Promise<T | undefined>, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value !== undefined) return value;
    } catch (err) {
      lastError = err;
    }
    await sleep(300);
  }
  throw new Error(`timed out waiting for ${what}${lastError ? `: ${String(lastError)}` : ""}`);
}

/** release/ からパッケージ版の実行ファイルを探す（UGE_E2E_APP で指定もできる） */
function findPackagedApp(): string {
  if (process.env.UGE_E2E_APP) return process.env.UGE_E2E_APP;
  const release = path.join(FRONTEND_DIR, "release");
  const candidates = [
    path.join(release, "win-unpacked", "frontend.exe"),
    path.join(release, "linux-unpacked", "frontend"),
    ...(existsSync(release)
      ? readdirSync(release)
          .filter((d) => d.startsWith("mac"))
          .map((d) => path.join(release, d, "frontend.app", "Contents", "MacOS", "frontend"))
      : []),
  ];
  const found = candidates.find((c) => existsSync(c));
  if (!found) {
    throw new Error(
      `packaged app not found under ${release}. Build it first: bun run build:electron --dir`,
    );
  }
  return found;
}

const pieceCount = (page: Page) => page.locator(".tictactoe-board .piece").count();

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const pageErrors: string[] = [];
  let log = "";
  let child: ChildProcess | undefined;
  let browser: Browser | undefined;
  let page: Page | undefined;
  try {
    // ELECTRON_RUN_AS_NODE が残っていると Node として起動してしまう（VS Code のターミナルなど）
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const args = ["--offline", `--remote-debugging-port=${CDP_PORT}`];
    if (process.platform === "linux") args.push("--no-sandbox");
    child = spawn(findPackagedApp(), args, { env, stdio: ["ignore", "pipe", "pipe"] });
    const append = (d: Buffer) => {
      log = (log + d.toString()).slice(-20_000);
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.on("exit", (code) => pageErrors.push(`electron exited (${code})`));

    browser = await waitFor("CDP", () =>
      chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`).catch(() => undefined),
    );
    // サーバーの起動を待ってからウィンドウが開く（オフラインの画面は別のセッション persist:offline）
    page = await waitFor(
      "app window",
      async () =>
        browser!
          .contexts()
          .flatMap((c) => c.pages())
          .find((p) => p.url().startsWith("app://")),
      60_000,
    );
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.text().includes("Content Security Policy")) pageErrors.push(`CSP: ${msg.text()}`);
    });
    const p = page;

    // 1. ログイン画面（前に動かしたときのログイン状態が残っていることがあるので消してから）
    await p.waitForLoadState("load");
    await p.evaluate(() => localStorage.clear());
    await p.goto("app://bundle/");
    await p.waitForURL(/^app:\/\/bundle\/login/, { timeout: 30_000 });
    await p.locator('[data-testid="offline-notice"]').waitFor({ timeout: 15_000 });
    const apiBaseUrl = await p.evaluate(() => window.electronAPI?.apiBaseUrl);
    if (!apiBaseUrl?.startsWith("http://127.0.0.1:")) {
      throw new Error(`unexpected offline server url: ${String(apiBaseUrl)}`);
    }
    console.log(`ok: login screen with the offline notice (server ${apiBaseUrl})`);

    // 2. ゲストでログイン → 三目並べで AI 対戦 → 指すと AI が指し返す
    await p.locator('[data-testid="guest-display-name"] input').fill("Offline");
    await p.locator('[data-testid="submit-guest"]').click();
    await p.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15_000 });
    console.log("ok: logged in as a guest");

    await p.goto("app://bundle/rooms/tictactoe");
    await p
      .getByRole("button", { name: /新しいルームを作成|create new room/i })
      .first()
      .click();
    await p.locator('[data-testid="create-ai"]').click();
    const confirm = p.locator('[data-testid="create-confirm"]');
    await confirm.waitFor({ timeout: 2_000 }).then(
      () => confirm.click(),
      () => undefined,
    );
    await p.waitForURL(/\/game\/tictactoe\//, { timeout: 15_000 });
    await p.locator(".tictactoe-board .cell").first().waitFor({ timeout: 15_000 });
    // 先手が AI のこともある（AI の手番に押したマスは断られる）ので、自分の駒と AI の返しの 2 つが増えるまで試す
    const played = await waitFor(
      "a move and the AI reply",
      async () => {
        const before = await pieceCount(p);
        await p.locator(".tictactoe-board .cell:not(:has(.piece))").first().click();
        const deadline = Date.now() + 8_000;
        while (Date.now() < deadline) {
          const after = await pieceCount(p);
          if (after >= before + 2) return { before, after };
          await sleep(300);
        }
        return undefined;
      },
      40_000,
    );
    console.log(`ok: played against the AI offline (${played.before} -> ${played.after} pieces)`);

    if (pageErrors.length > 0) throw new Error(`page errors:\n${pageErrors.join("\n")}`);
    console.log("electron offline smoke test passed");
  } catch (err) {
    if (page)
      await page.screenshot({ path: path.join(OUT_DIR, "offline-failure.png") }).catch(() => {});
    console.error(err);
    if (pageErrors.length > 0) console.error(`page errors:\n${pageErrors.join("\n")}`);
    console.error(`--- electron ---\n${log}`);
    process.exitCode = 1;
  } finally {
    await browser?.close().catch(() => {});
    child?.kill();
  }
}

await main();
