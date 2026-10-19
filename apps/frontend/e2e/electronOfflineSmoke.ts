// apps/frontend/e2e/electronOfflineSmoke.ts
//
// デスクトップ版のオフラインモードのスモークテスト（bun run test:electron:offline）。Node 22.18+ で実行する
// （electronSmoke.ts と同じ理由）。ビルド済みのアプリを `--offline` で起動し、CDP で操作して次を確かめる:
//   1. 同梱のサーバー（resources/sidecar、apps/backend/scripts/buildSidecar.ts）が起動し、ホストはローカルの
//      管理者アカウントでログインした状態で始まる（ログイン画面を出さない）
//   2. 組み込みのゲーム（三目並べ）で AI 対戦の部屋を作り、手を指すと AI（Worker）が指し返す
//   3. 管理画面から署名した .ugex（SDK の雛形の石取り）をインストールでき、そのゲームで AI と指せる
//      （サイドカーの中のサンドボックス・適合性テスト。信頼する鍵は UGE_EXTENSION_TRUSTED_KEYS で渡す）
//   3b. React で書いた盤面（SDK の React の雛形。@engine/sdk/react）も同じようにインストールして AI と指せる
//      （拡張機能の盤面は別オリジン扱いの iframe の中で動き、React もバンドルに含まれる。CSP の下で動くこと）
//   4. アプリを起動し直しても、インストールした拡張機能が残っている（EXTENSIONS_STORE_DIR）
//   どこかで CSP（src/security/csp.ts。手元のサーバーのポートは起動ごとに決まる）の違反が報告されたら失敗にする
//
// 前提: アプリをビルドしておく（サイドカーも作られる）: bun run build:electron --dir
// バックエンドは起動しない（アプリが自分で起動する）。インターネットにもつながない。
// データの置き場所（userData）は毎回まっさらな一時ディレクトリ（UGE_USER_DATA_DIR）。
import { spawn, type ChildProcess } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";

const FRONTEND_DIR = fileURLToPath(new URL("..", import.meta.url));
const REPO_DIR = path.resolve(FRONTEND_DIR, "../..");
const CDP_PORT = Number(process.env.UGE_E2E_CDP_PORT ?? "9334");
const OUT_DIR = process.env.UGE_E2E_OUT ?? path.join(FRONTEND_DIR, "e2e-results");
const EXTENSION_ID = "@example/ext-nim";
const GAME_TYPE = "nim_template";
const REACT_EXTENSION_ID = "@example/ext-breakthrough-react";
const REACT_GAME_TYPE = "breakthrough_react_template";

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

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, { cwd: REPO_DIR, stdio: "inherit" });
    proc.on("error", reject);
    proc.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} exited ${code}`)),
    );
  });
}

const pieceCount = (page: Page) => page.locator(".tictactoe-board .piece").count();
/** React の雛形の盤面: マスごとの駒（席の class か "-"） */
const breakthroughBoard = (page: Page) =>
  boardFrame(page)
    .locator(".breakthrough-cell")
    .evaluateAll((cells) =>
      cells.map((c) => c.querySelector(".breakthrough-piece")?.className ?? "-"),
    );
const stoneCount = (page: Page) => boardFrame(page).locator(".nim-board .nim-stone").count();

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

interface RunningApp {
  child: ChildProcess;
  browser: Browser;
  page: Page;
}

/** アプリを起動して、画面（app://）が出るまで待つ */
async function launchApp(
  env: NodeJS.ProcessEnv,
  pageErrors: string[],
  appendLog: (d: Buffer) => void,
): Promise<RunningApp> {
  const args = ["--offline", `--remote-debugging-port=${CDP_PORT}`];
  if (process.platform === "linux") args.push("--no-sandbox");
  const child = spawn(findPackagedApp(), args, { env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", appendLog);
  child.stderr?.on("data", appendLog);
  const browser = await waitFor("CDP", () =>
    chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`).catch(() => undefined),
  );
  // サーバーの起動を待ってからウィンドウが開く（オフラインの画面は別のセッション persist:offline）
  const page = await waitFor(
    "app window",
    async () =>
      browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url().startsWith("app://")),
    60_000,
  );
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.text().includes("Content Security Policy")) pageErrors.push(`CSP: ${msg.text()}`);
  });
  await page.waitForLoadState("load");
  return { child, browser, page };
}

/** アプリを閉じる（CDP で閉じると main の will-quit が走り、サーバーも止まる） */
async function closeApp(app: RunningApp) {
  if (app.child.exitCode === null) {
    const exited = new Promise((resolve) => app.child.once("exit", resolve));
    await app.browser.close().catch(() => {});
    await Promise.race([exited, sleep(10_000)]);
  }
  app.child.kill();
}

async function createAiRoom(p: Page, gameType: string) {
  await p.goto(`app://bundle/rooms/${gameType}`);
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
  await p.waitForURL(new RegExp(`/game/${gameType}/`), { timeout: 15_000 });
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const work = mkdtempSync(path.join(tmpdir(), "uge-offline-e2e-"));
  const pageErrors: string[] = [];
  let log = "";
  const appendLog = (d: Buffer) => {
    log = (log + d.toString()).slice(-20_000);
  };
  let app: RunningApp | undefined;
  try {
    // --- 署名の鍵と .ugex（SDK の雛形の石取り）。鍵はアプリに UGE_EXTENSION_TRUSTED_KEYS で信頼させる ---
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const signingKey = path.join(work, "signing-key.txt");
    writeFileSync(
      signingKey,
      privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    );
    const spki = publicKey.export({ format: "der", type: "spki" });
    const trustedKey = `e2e:${spki.subarray(spki.length - 32).toString("base64")}`;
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

    const reactUgex = path.join(work, "breakthrough-react.ugex");
    await run("bun", [
      "packages/extension-builder/cli.ts",
      "build",
      "packages/sdk/templates/react",
      "--out",
      path.join(work, "breakthrough-react"),
      "--pack",
      reactUgex,
      "--sign-key",
      signingKey,
    ]);

    // ELECTRON_RUN_AS_NODE が残っていると Node として起動してしまう（VS Code のターミナルなど）
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      UGE_USER_DATA_DIR: path.join(work, "user-data"),
      UGE_EXTENSION_TRUSTED_KEYS: trustedKey,
    };
    delete env.ELECTRON_RUN_AS_NODE;

    // 1. ホストはログインした状態で始まる
    app = await launchApp(env, pageErrors, appendLog);
    let p = app.page;
    const apiBaseUrl = await p.evaluate(() => window.electronAPI?.apiBaseUrl);
    if (!apiBaseUrl?.startsWith("http://127.0.0.1:")) {
      throw new Error(`unexpected offline server url: ${String(apiBaseUrl)}`);
    }
    await p.goto("app://bundle/selection");
    await p.locator('[data-testid="offline-badge"]').waitFor({ timeout: 15_000 });
    if (p.url().includes("/login")) throw new Error("the host should not see the login screen");
    const hostName = await p.evaluate(() => localStorage.getItem("game_username"));
    console.log(`ok: host is logged in without the login screen as ${hostName} (${apiBaseUrl})`);

    // 2. 三目並べで AI 対戦。先手が AI のこともある（AI の手番に押したマスは断られる）ので、
    //    自分の駒と AI の返しの 2 つが増えるまで試す
    await createAiRoom(p, "tictactoe");
    await p.locator(".tictactoe-board .cell").first().waitFor({ timeout: 15_000 });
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

    // 3. 管理画面から .ugex をインストール → そのゲームで AI と指す
    await p.goto("app://bundle/admin/extensions");
    await p.locator('[data-testid="trusted-keys"]').waitFor({ timeout: 15_000 });
    await p.locator('[data-testid="file"] input[type=file]').setInputFiles(ugex);
    await p.locator('[data-testid="install"]').click();
    await waitFor(
      "extension installed",
      async () => {
        const list = (await (await fetch(new URL("/extensions", apiBaseUrl))).json()) as {
          manifest?: { id?: string };
        }[];
        return list.some((b) => b.manifest?.id === EXTENSION_ID) ? true : undefined;
      },
      90_000,
    );
    console.log("ok: a signed extension was installed offline from the admin screen");

    await createAiRoom(p, GAME_TYPE);
    await boardFrame(p).locator(".nim-board .nim-stone").first().waitFor({ timeout: 15_000 });
    await assertBoardIsolated(p);
    const take = boardFrame(p).locator(".nim-actions button:not(.nim-resign):enabled").first();
    await take.waitFor({ timeout: 15_000 });
    const before = await stoneCount(p);
    await take.click();
    await waitFor("stones to decrease", async () =>
      (await stoneCount(p)) < before ? true : undefined,
    );
    console.log(`ok: played the extension game offline (${before} -> ${await stoneCount(p)})`);

    // 3b. React の盤面の拡張機能をインストール → AI と指す。駒を順に押して行き先が光ったら、そこへ動かす。
    //     AI が先手のこともあるので、自分の手番（行き先が光る駒がある）になるまで試し、自分の 1 手（2 マス）と
    //     AI の返し（2 マス以上）で盤が 4 マス以上変わるのを待つ
    await p.goto("app://bundle/admin/extensions");
    await p.locator('[data-testid="file"] input[type=file]').setInputFiles(reactUgex);
    await p.locator('[data-testid="install"]').click();
    await waitFor(
      "React extension installed",
      async () => {
        const list = (await (await fetch(new URL("/extensions", apiBaseUrl))).json()) as {
          manifest?: { id?: string };
        }[];
        return list.some((b) => b.manifest?.id === REACT_EXTENSION_ID) ? true : undefined;
      },
      90_000,
    );
    await createAiRoom(p, REACT_GAME_TYPE);
    await boardFrame(p)
      .locator(".breakthrough-board .breakthrough-piece")
      .first()
      .waitFor({ timeout: 15_000 });
    const changed = await waitFor(
      "a move on the React board and the AI reply",
      async () => {
        const before = await breakthroughBoard(p);
        const cells = boardFrame(p).locator(".breakthrough-cell");
        const count = await cells.count();
        // 自分の駒は下の 2 列（席 "2" でも盤を回して下に描く）なので、後ろから押す
        for (let i = count - 1; i >= 0; i--) {
          await cells.nth(i).click();
          if ((await boardFrame(p).locator(".breakthrough-target").count()) > 0) break;
        }
        if ((await boardFrame(p).locator(".breakthrough-target").count()) === 0) return undefined;
        await boardFrame(p).locator(".breakthrough-target").first().click();
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline) {
          const after = await breakthroughBoard(p);
          const diff = after.filter((v, i) => v !== before[i]).length;
          if (diff >= 4) return diff;
          await sleep(300);
        }
        return undefined;
      },
      40_000,
    );
    console.log(`ok: played the React board game offline (${changed} squares changed)`);

    // 4. 起動し直しても拡張機能が残っている
    await closeApp(app);
    app = await launchApp(env, pageErrors, appendLog);
    p = app.page;
    await p.goto("app://bundle/selection");
    await p
      .getByText(/石取り（雛形）|Nim \(template\)/)
      .first()
      .waitFor({ timeout: 30_000 });
    console.log("ok: the installed extension is still there after restarting the app");

    if (pageErrors.length > 0) throw new Error(`page errors:\n${pageErrors.join("\n")}`);
    console.log("electron offline smoke test passed");
  } catch (err) {
    if (app) {
      await app.page
        .screenshot({ path: path.join(OUT_DIR, "offline-failure.png") })
        .catch(() => {});
    }
    console.error(err);
    if (pageErrors.length > 0) console.error(`page errors:\n${pageErrors.join("\n")}`);
    console.error(`--- electron ---\n${log}`);
    process.exitCode = 1;
  } finally {
    if (app) await closeApp(app);
    // 終わったサーバーがファイルを放すのを待ちきれないことがある（Windows）。片付けの失敗では落とさない
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (err) {
      console.warn(`could not remove ${work}: ${String(err)}`);
    }
  }
}

await main();
