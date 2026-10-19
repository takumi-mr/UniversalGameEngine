// apps/frontend/e2e/electronSmoke.ts
//
// Electron のパッケージ版のスモークテスト（bun run test:electron）。Node 22.18+ で実行する（.ts を直接読む。
// Bun だと playwright の CDP 接続が WebSocket の違いで繋がらない）。
// ビルド済みのアプリ（release/<platform>-unpacked）を起動し、CDP（playwright-core）で操作して次を確かめる:
//   1. 画面が出る（ログイン画面）。main が起動時に落ちない・画面が同梱されている
//   2. 管理画面から .ugex（SDK の雛形の石取り。その場で作った鍵で署名し、バックエンドにその鍵を信頼させる）を
//      インストールでき、ゲーム一覧に出る
//   3. そのゲームで AI 対戦の部屋を作り、盤面が出て、手を指せる（盤面は別オリジン扱いの iframe の中。ページに触れないこと）
//   4. 深いルートで再読み込みしても画面が出る / ルート絶対パスの静的ファイルが app:// で引ける
//   どこかで CSP（src/security/csp.ts）の違反が報告されたら失敗にする
//
// 前提: アプリは VITE_API_BASE_URL=<UGE_E2E_API（既定 http://127.0.0.1:3123）> でビルドしておく
//   VITE_API_BASE_URL=http://127.0.0.1:3123 bun run build:electron --dir
// バックエンド（IN_MEMORY_STORE、DB 不要）と .ugex はこのスクリプトが用意する。
// 失敗したときはスクリーンショットを UGE_E2E_OUT（既定 apps/frontend/e2e-results）に残す。
import { spawn, type ChildProcess } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";

const FRONTEND_DIR = fileURLToPath(new URL("..", import.meta.url));
const REPO_DIR = path.resolve(FRONTEND_DIR, "../..");
const API = process.env.UGE_E2E_API ?? "http://127.0.0.1:3123";
const GRPC_PORT = process.env.UGE_E2E_GRPC_PORT ?? "40051";
const CDP_PORT = Number(process.env.UGE_E2E_CDP_PORT ?? "9333");
const OUT_DIR = process.env.UGE_E2E_OUT ?? path.join(FRONTEND_DIR, "e2e-results");
const ADMIN = { username: "e2e_admin", password: "e2e-password" };
const EXTENSION_ID = "@example/ext-nim";
const GAME_TYPE = "nim_template";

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
      `packaged app not found under ${release}. Build it first: VITE_API_BASE_URL=${API} bun run build:electron --dir`,
    );
  }
  return found;
}

function start(command: string, args: string[], env: NodeJS.ProcessEnv, label: string) {
  const proc = spawn(command, args, { env, cwd: REPO_DIR, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  const append = (d: Buffer) => {
    log = (log + d.toString()).slice(-20_000);
  };
  proc.stdout?.on("data", append);
  proc.stderr?.on("data", append);
  return { proc, log: () => `--- ${label} ---\n${log}` };
}

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, { cwd: REPO_DIR, stdio: "inherit" });
    proc.on("error", reject);
    proc.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} exited ${code}`)),
    );
  });
}

async function postJson(url: string, body: unknown, token?: string) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json().catch(() => ({}))) as Record<string, unknown>,
  };
}

async function stoneCount(page: Page) {
  return boardFrame(page).locator(".nim-board .nim-stone").count();
}

/** 拡張機能の盤面（別オリジン扱いの iframe。src/boardFrame/）の中 */
const boardFrame = (page: Page) => page.frameLocator("iframe.uge-board-frame");

/** 盤面の iframe がページと別のオリジン（opaque）で、ページの localStorage・DOM に触れないこと */
async function assertBoardIsolated(page: Page): Promise<void> {
  const frame = await (await page.waitForSelector("iframe.uge-board-frame")).contentFrame();
  if (!frame) throw new Error("the board iframe has no frame");
  const probe = await frame.evaluate(() => {
    const blocked = (fn: () => unknown) => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };
    return {
      origin: self.origin,
      storage: blocked(() => localStorage.length),
      parent: blocked(() => parent.document.title),
    };
  });
  if (probe.origin !== "null" || !probe.storage || !probe.parent) {
    throw new Error(`the board iframe is not isolated: ${JSON.stringify(probe)}`);
  }
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const work = mkdtempSync(path.join(tmpdir(), "uge-electron-e2e-"));
  const children: ChildProcess[] = [];
  const logs: (() => string)[] = [];
  const pageErrors: string[] = [];
  let browser: Browser | undefined;
  let page: Page | undefined;
  try {
    // --- 署名の鍵（uge-ext keygen と同じ形: 秘密鍵は PKCS#8 の base64、公開鍵は 32 バイトの base64） ---
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const signingKey = path.join(work, "signing-key.txt");
    writeFileSync(
      signingKey,
      privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    );
    const spki = publicKey.export({ format: "der", type: "spki" });
    const trustedKeys = `e2e:${spki.subarray(spki.length - 32).toString("base64")}`;

    // --- 拡張機能（.ugex）: SDK の雛形をビルドして署名する（組み込みのゲームと type が重ならない） ---
    const ugex = path.join(work, "nim.ugex");
    await run("bun", [
      "packages/extension-builder/cli.ts",
      "build",
      "packages/sdk/templates/game-extension",
      "--out",
      path.join(work, "nim"),
      "--pack",
      ugex,
      "--sign-key",
      signingKey,
    ]);

    // --- バックエンド（IN_MEMORY_STORE: インメモリ、DB 不要） ---
    const apiUrl = new URL(API);
    const backend = start(
      "bun",
      ["run", "apps/backend/server.ts"],
      {
        ...process.env,
        IN_MEMORY_STORE: "true",
        PORT: apiUrl.port,
        GRPC_PORT,
        ADMIN_USERS: ADMIN.username,
        EXTENSION_TRUSTED_KEYS: trustedKeys,
        EXTENSIONS_DIR: path.join(work, "extensions"),
        EXTENSIONS_CACHE_DIR: path.join(work, "extensions-cache"),
      },
      "backend",
    );
    children.push(backend.proc);
    logs.push(backend.log);
    await waitFor("backend /health", async () =>
      (await fetch(new URL("/health", API)).catch(() => null))?.ok ? true : undefined,
    );
    let auth = await postJson(new URL("/auth/register", API).href, ADMIN);
    if (typeof auth.body.token !== "string")
      auth = await postJson(new URL("/auth/login", API).href, ADMIN);
    const token = auth.body.token;
    if (typeof token !== "string") throw new Error(`cannot log in: ${JSON.stringify(auth)}`);

    // --- アプリ（ELECTRON_RUN_AS_NODE が残っていると Node として起動してしまう。VS Code のターミナルなど） ---
    const appEnv: NodeJS.ProcessEnv = { ...process.env };
    delete appEnv.ELECTRON_RUN_AS_NODE;
    const appArgs = [`--remote-debugging-port=${CDP_PORT}`];
    if (process.platform === "linux") appArgs.push("--no-sandbox");
    const app = start(findPackagedApp(), appArgs, appEnv, "electron");
    children.push(app.proc);
    logs.push(app.log);
    app.proc.on("exit", (code) => pageErrors.push(`electron exited (${code})`));

    browser = await waitFor("CDP", () =>
      chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`).catch(() => undefined),
    );
    const context = browser.contexts()[0]!;
    page = await waitFor("app window", async () =>
      context.pages().find((p) => p.url().startsWith("app://")),
    );
    page.on("pageerror", (err) => pageErrors.push(err.message));
    // CSP（src/security/csp.ts）で止められたものがあれば失敗にする（画面・拡張機能が必要なものを止めていないか）
    page.on("console", (msg) => {
      if (msg.text().includes("Content Security Policy")) pageErrors.push(`CSP: ${msg.text()}`);
    });
    const p = page;

    // 1. 画面が出る（前に動かしたときのログイン状態が残っていることがあるので消してから）
    await p.waitForLoadState("load");
    await p.evaluate(() => localStorage.clear());
    await p.goto("app://bundle/");
    await p.waitForURL(/^app:\/\/bundle\/login/, { timeout: 30_000 });
    await p.locator("input[type=password]").first().waitFor({ timeout: 15_000 });
    console.log("ok: login screen");

    // 2. 管理画面から .ugex をインストール → ゲーム一覧に出る
    await p.evaluate(
      ({ token, userId }) => {
        localStorage.setItem("game_token", token);
        localStorage.setItem("game_username", userId);
        localStorage.setItem("game_display_name", userId);
      },
      { token, userId: ADMIN.username },
    );
    await p.goto("app://bundle/admin/extensions");
    await p.locator('[data-testid="file"] input[type=file]').setInputFiles(ugex);
    await p.locator('[data-testid="install"]').click();
    await waitFor(
      "extension installed",
      async () => {
        const list = (await (await fetch(new URL("/extensions", API))).json()) as {
          manifest?: { id?: string };
        }[];
        return list.some((b) => b.manifest?.id === EXTENSION_ID) ? true : undefined;
      },
      60_000,
    );
    console.log("ok: extension installed from the admin screen");

    await p.goto("app://bundle/selection");
    await p
      .getByText(/石取り（雛形）|Nim \(template\)/)
      .first()
      .waitFor({ timeout: 15_000 });
    console.log("ok: extension shows up in the game list");

    // 3. AI 対戦の部屋を作り、盤面が出て、手を指せる
    await p.goto(`app://bundle/rooms/${GAME_TYPE}`);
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
    await p.waitForURL(new RegExp(`/game/${GAME_TYPE}/`), { timeout: 15_000 });
    await boardFrame(p).locator(".nim-board .nim-stone").first().waitFor({ timeout: 15_000 });
    await assertBoardIsolated(p);
    const take = boardFrame(p).locator(".nim-actions button:not(.nim-resign):enabled").first();
    await take.waitFor({ timeout: 15_000 });
    const before = await stoneCount(p);
    await take.click();
    await waitFor("stones to decrease", async () =>
      (await stoneCount(p)) < before ? true : undefined,
    );
    console.log(`ok: board rendered and a move was played (${before} -> ${await stoneCount(p)})`);

    // 4. 深いルートの再読み込み・ルート絶対パスの静的ファイル
    await p.reload();
    await boardFrame(p).locator(".nim-board").waitFor({ timeout: 15_000 });
    const statuses = await p.evaluate(async () => ({
      favicon: (await fetch("/favicon.svg")).status,
      missingSound: (await fetch("/sounds/common/__e2e_missing__.mp3")).status,
    }));
    if (statuses.favicon !== 200 || statuses.missingSound !== 404) {
      throw new Error(`unexpected static file statuses: ${JSON.stringify(statuses)}`);
    }
    console.log("ok: deep-link reload and static files over app://");

    if (pageErrors.length > 0) throw new Error(`page errors:\n${pageErrors.join("\n")}`);
    console.log("electron smoke test passed");
  } catch (err) {
    if (page) await page.screenshot({ path: path.join(OUT_DIR, "failure.png") }).catch(() => {});
    console.error(err);
    if (pageErrors.length > 0) console.error(`page errors:\n${pageErrors.join("\n")}`);
    for (const log of logs) console.error(log());
    process.exitCode = 1;
  } finally {
    await browser?.close().catch(() => {});
    for (const child of children) child.kill();
    rmSync(work, { recursive: true, force: true });
  }
}

await main();
