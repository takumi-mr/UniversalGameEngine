// apps/frontend/e2e/electronLanSmoke.ts
//
// デスクトップ版のオフラインモードを LAN に公開したときのスモークテスト（bun run test:electron:lan）。
// Node 22.18+ で実行する（electronSmoke.ts と同じ理由）。ビルド済みのアプリを `--offline --lan` で起動し、
// ホスト（アプリの画面）と参加者（別のブラウザ。システムの Chrome）で次を確かめる:
//   1. ホスト: 同梱のサーバーが LAN に公開され（決まったポート）、画面のバーに「LAN に公開中」と接続先が出る
//   2. 参加者: ブラウザでホストのサーバーを開くだけで画面が出る（サーバーが dist と runtime-config.js を配る）。
//      接続先がこのページのオリジンになり、オフラインの案内つきのログイン画面になる
//   3. ホストがプライベートの部屋（人間同士の三目並べ）を作り、画面に出る PIN を参加者に伝える。参加者がその URL を
//      開くと PIN を求められ、違う PIN は断られ、正しい PIN で着席して、互いに 1 手ずつ指せる
//   どちらかで CSP の違反が報告されたら失敗にする
//
// 参加者は 127.0.0.1 から開く（CI に LAN が無くても動くように。サーバーは 0.0.0.0 で待ち受けている）。
// 前提: アプリをビルドしておく（サイドカーも作られる）: bun run build:electron --dir。Chrome が入っていること
// （UGE_E2E_CHROME で実行ファイルを指定もできる）
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { discoverHosts } from "../electron/lanDiscovery.ts";

const FRONTEND_DIR = fileURLToPath(new URL("..", import.meta.url));
const CDP_PORT = Number(process.env.UGE_E2E_CDP_PORT ?? "9335");
const OUT_DIR = process.env.UGE_E2E_OUT ?? path.join(FRONTEND_DIR, "e2e-results");
/** electron/offlineServer.ts の LAN_PORT */
const LAN_PORT = 47100;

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

/** CSP の違反・画面のエラーを集める */
function watchPage(page: Page, label: string, errors: string[]) {
  page.on("pageerror", (err) => errors.push(`${label}: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.text().includes("Content Security Policy")) errors.push(`${label} CSP: ${msg.text()}`);
  });
}

async function loginAsGuest(page: Page, name: string) {
  await page.locator('[data-testid="offline-notice"]').waitFor({ timeout: 15_000 });
  await page.locator('[data-testid="guest-display-name"] input').fill(name);
  await page.locator('[data-testid="submit-guest"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15_000 });
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const work = mkdtempSync(path.join(tmpdir(), "uge-lan-e2e-"));
  const pageErrors: string[] = [];
  let log = "";
  let child: ChildProcess | undefined;
  let app: Browser | undefined;
  let chrome: Browser | undefined;
  let host: Page | undefined;
  let guest: Page | undefined;
  try {
    // --- ホスト: アプリを LAN に公開して起動 ---
    // データの置き場所（userData）は毎回まっさらに
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      UGE_USER_DATA_DIR: path.join(work, "user-data"),
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const args = ["--offline", "--lan", `--remote-debugging-port=${CDP_PORT}`];
    if (process.platform === "linux") args.push("--no-sandbox");
    child = spawn(findPackagedApp(), args, { env, stdio: ["ignore", "pipe", "pipe"] });
    const append = (d: Buffer) => {
      log = (log + d.toString()).slice(-20_000);
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.on("exit", (code) => pageErrors.push(`electron exited (${code})`));

    app = await waitFor("CDP", () =>
      chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`).catch(() => undefined),
    );
    host = await waitFor(
      "app window",
      async () =>
        app!
          .contexts()
          .flatMap((c) => c.pages())
          .find((p) => p.url().startsWith("app://")),
      60_000,
    );
    watchPage(host, "host", pageErrors);
    const h = host;
    await h.waitForLoadState("load");
    const apiBaseUrl = await h.evaluate(() => window.electronAPI?.apiBaseUrl);
    if (apiBaseUrl !== `http://127.0.0.1:${LAN_PORT}`) {
      throw new Error(`the LAN server should listen on ${LAN_PORT}: ${String(apiBaseUrl)}`);
    }
    // ホストはローカルの管理者アカウントでログインした状態で始まる
    await h.goto("app://bundle/selection");
    await h.locator('[data-testid="offline-badge"]').click();
    const lanUrls = await h.evaluate(() => window.electronAPI?.lanUrls ?? []);
    if (lanUrls.length > 0) {
      await h.locator('[data-testid="lan-url"]').first().waitFor({ timeout: 5_000 });
    }
    await h.keyboard.press("Escape");
    console.log(`ok: host is sharing on LAN (${lanUrls.join(", ") || "no LAN address here"})`);

    // ホストは mDNS で広告している（他の PC のデスクトップ版の「LAN のホストを探す」が見つける）
    const found = await waitFor(
      "the host on mDNS",
      async () =>
        (await discoverHosts(2_000)).find((host) => new URL(host.url).port === String(LAN_PORT)),
      20_000,
    );
    console.log(`ok: the host was found on mDNS as "${found.name}" (${found.url})`);

    // --- 参加者: 別のブラウザでホストのサーバーを開く ---
    chrome = await chromium.launch({
      ...(process.env.UGE_E2E_CHROME
        ? { executablePath: process.env.UGE_E2E_CHROME }
        : { channel: "chrome" }),
      headless: true,
    });
    guest = await chrome.newPage();
    watchPage(guest, "guest", pageErrors);
    const g = guest;
    const origin = `http://127.0.0.1:${LAN_PORT}`;
    await g.goto(`${origin}/`);
    await g.waitForURL(/\/login/, { timeout: 30_000 });
    const runtime = await g.evaluate(
      () => (globalThis as { __UGE_RUNTIME_CONFIG__?: unknown }).__UGE_RUNTIME_CONFIG__,
    );
    if (JSON.stringify(runtime) !== JSON.stringify({ apiBaseUrl: origin, lan: true })) {
      throw new Error(`unexpected runtime config: ${JSON.stringify(runtime)}`);
    }
    await loginAsGuest(g, "Guest");
    console.log("ok: guest opened the host in a browser and logged in");

    // --- ホストがプライベートの部屋を作り、参加者が URL を開いて PIN で着席 → 1 手ずつ ---
    await h.goto("app://bundle/rooms/tictactoe");
    await h
      .getByRole("button", { name: /新しいルームを作成|create new room/i })
      .first()
      .click();
    await h.locator('[data-testid="create-private"]').click();
    await h.locator('[data-testid="create-confirm"]').click();
    await h.waitForURL(/\/game\/tictactoe\//, { timeout: 15_000 });
    const pin =
      (await h.locator('[data-testid="room-pin"] .pin-value').textContent())?.trim() ?? "";
    if (!/^\d{6}$/.test(pin)) throw new Error(`the host should see a 6-digit PIN: ${pin}`);
    const gamePath = new URL(h.url()).pathname;

    await g.goto(`${origin}${gamePath}`);
    const pinInput = g.locator('[data-testid="pin-input"] input');
    await pinInput.waitFor({ timeout: 15_000 });
    await pinInput.fill(pin === "000000" ? "111111" : "000000");
    await g.locator('[data-testid="pin-submit"]').click();
    await g.locator('[data-testid="pin-dialog"] .v-messages__message').waitFor({ timeout: 10_000 });
    console.log("ok: a wrong PIN was refused");
    await pinInput.fill(pin);
    await g.locator('[data-testid="pin-submit"]').click();
    await g.locator(".tictactoe-board .cell").first().waitFor({ timeout: 15_000 });
    // 部屋に入れた人には、招待用に PIN が出る
    await g.locator('[data-testid="room-pin"]').waitFor({ timeout: 5_000 });
    console.log("ok: guest joined the private room with the PIN");
    await h.locator(".tictactoe-board .cell").first().waitFor({ timeout: 15_000 });

    // どちらが先手かは決まっていないので、駒が増えるまで両方で空いているマスを押す（手番でない方は断られる）
    const finished = async (p: Page) =>
      (await p.locator('[data-testid="finished-bar"]').count()) > 0;
    // 終局するまで（三目並べは最大 9 手。空いている左上から埋めると 7 手目で先手が揃う）
    for (let target = 1; target <= 9; target++) {
      if ((await finished(h)) && (await finished(g))) break;
      await waitFor(
        `piece #${target}`,
        async () => {
          for (const p of [h, g]) {
            if ((await pieceCount(p)) >= target) break;
            await p.locator(".tictactoe-board .cell:not(:has(.piece))").first().click();
            await sleep(700);
          }
          const [hc, gc] = [await pieceCount(h), await pieceCount(g)];
          return (hc >= target && gc >= target) || (await finished(g)) ? true : undefined;
        },
        20_000,
      );
      if (target === 2) console.log("ok: host and guest each played a move over LAN");
    }
    await g.locator('[data-testid="finished-bar"]').waitFor({ timeout: 15_000 });
    await h.locator('[data-testid="finished-bar"]').waitFor({ timeout: 15_000 });
    console.log(`ok: the game finished (${await pieceCount(g)} pieces)`);

    // --- リプレイ: 終局後にファイルに保存し、部屋から見て、保存したファイルを読み込んで見る ---
    const [download] = await Promise.all([
      g.waitForEvent("download", { timeout: 15_000 }),
      g.locator('[data-testid="replay-save"]').click(),
    ]);
    const replayFile = path.join(work, download.suggestedFilename());
    await download.saveAs(replayFile);
    const saved = JSON.parse(readFileSync(replayFile, "utf8")) as {
      gameType?: string;
      actions?: { type: string }[];
      finalServerSeed?: string;
    };
    if (
      !replayFile.endsWith(".uge-replay.json") ||
      saved.gameType !== "tictactoe" ||
      !saved.finalServerSeed ||
      (saved.actions ?? []).filter((a) => a.type === "PLACE").length !== (await pieceCount(g))
    ) {
      throw new Error(`unexpected replay file ${download.suggestedFilename()}`);
    }
    console.log(`ok: the replay was saved to a file (${download.suggestedFilename()})`);

    await g.locator('[data-testid="replay-open"]').click();
    await g.waitForURL(/\/replay\/tictactoe\//, { timeout: 15_000 });
    await g.locator(".tictactoe-board").waitFor({ timeout: 15_000 });
    console.log("ok: the replay opens from the finished room");

    // 部屋の一覧: 終局した部屋にリプレイのボタンが出る（部屋が片付けられるまで）
    await g.goto(`${origin}/rooms/tictactoe`);
    await g.locator('[data-testid="room-replay"]').first().waitFor({ timeout: 15_000 });
    console.log("ok: the finished room offers its replay in the room list");

    // 保存したファイルを読み込んで見る
    await g.goto(`${origin}/replay/tictactoe`);
    await g.locator('[data-testid="replay-upload-prompt"]').waitFor({ timeout: 15_000 });
    await g.locator('[data-testid="replay-file-input"]').setInputFiles(replayFile);
    await g.locator(".tictactoe-board").waitFor({ timeout: 15_000 });
    console.log("ok: the saved replay file loads in the replay viewer");

    if (pageErrors.length > 0) throw new Error(`page errors:\n${pageErrors.join("\n")}`);
    console.log("electron LAN smoke test passed");
  } catch (err) {
    if (host)
      await host.screenshot({ path: path.join(OUT_DIR, "lan-host-failure.png") }).catch(() => {});
    if (guest)
      await guest.screenshot({ path: path.join(OUT_DIR, "lan-guest-failure.png") }).catch(() => {});
    console.error(err);
    if (pageErrors.length > 0) console.error(`page errors:\n${pageErrors.join("\n")}`);
    console.error(`--- electron ---\n${log}`);
    process.exitCode = 1;
  } finally {
    await chrome?.close().catch(() => {});
    await app?.close().catch(() => {});
    child?.kill();
    // 終わったサーバーがファイルを放すのを待ちきれないことがある（Windows）。片付けの失敗では落とさない
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (err) {
      console.warn(`could not remove ${work}: ${String(err)}`);
    }
  }
}

await main();
