// uge-ext dev: 拡張機能をビルドしてバンドルとプレイグラウンドを配り、ビルドの状態を知らせる
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  defaultDevOutDir,
  isWatchedPath,
  startDevServer,
  stripAnsi,
  type DevAnalysisMessage,
  type DevServer,
} from "@engine/extension-builder/dev";

const TEMPLATE = join(import.meta.dir, "..", "sdk", "templates", "game-extension");

let tmp: string;
let playground: string;
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "uge-dev-"));
  // プレイグラウンドの代わりの静的ページ（本物は playground/build.ts が作る）
  playground = join(tmp, "playground");
  await mkdir(join(playground, "assets"), { recursive: true });
  await writeFile(join(playground, "index.html"), "<!doctype html><title>playground</title>");
  await writeFile(join(playground, "assets", "app.js"), "console.log(1)");
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const start = (root: string, outDir: string) =>
  startDevServer({ root, playgroundDir: playground, outDir, port: 0, watch: false, log: () => {} });

describe("startDevServer", () => {
  let server: DevServer;
  afterAll(async () => server?.close());

  it("ビルドしてバンドル・状態・プレイグラウンドを配る", async () => {
    server = await start(TEMPLATE, join(tmp, "out"));
    const status = await server.rebuild();
    expect(status.state).toBe("ok");
    // 最初のビルド（起動時）と、ここで呼んだビルド
    expect(status.build).toBeGreaterThanOrEqual(1);

    const manifest = await fetch(`${server.url}/bundle/manifest.json`);
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get("cache-control")).toBe("no-store");
    expect(((await manifest.json()) as { games: { type: string }[] }).games[0]?.type).toBe(
      "nim_template",
    );

    const res = await fetch(`${server.url}/__uge/status`);
    expect(((await res.json()) as { state: string }).state).toBe("ok");

    expect(await (await fetch(`${server.url}/`)).text()).toContain("playground");
    expect((await fetch(`${server.url}/assets/app.js`)).headers.get("content-type")).toContain(
      "javascript",
    );
    // ページの中で画面を切り替えるので、無いパスは index.html
    expect(await (await fetch(`${server.url}/some/route`)).text()).toContain("playground");
    // バンドルの外には出られない
    expect((await fetch(`${server.url}/bundle/..%2F..%2Fsecret`)).status).toBe(404);
  }, 60_000);

  it("ビルドの状態を Server-Sent Events で送る", async () => {
    const res = await fetch(`${server.url}/__uge/events`);
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    const text = new TextDecoder().decode(value);
    expect(text.startsWith("data: ")).toBe(true);
    expect(JSON.parse(text.slice(6))).toMatchObject({ state: "ok" });
  });

  it("適合性テストの結果を状態に載せる", async () => {
    const status = server.status();
    expect(status.checks?.map((r) => r.type)).toContain("nim_template");
    expect(status.checks?.every((r) => r.ok)).toBe(true);
  });

  it("ゲームを解析し、進み具合と報告を NDJSON で返す", async () => {
    const res = await fetch(`${server.url}/__uge/analyze`, {
      method: "POST",
      body: JSON.stringify({ config: { games: 40, seed: "dev" } }),
    });
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const messages = (await res.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as DevAnalysisMessage);
    const last = messages.at(-1)!;
    expect(last.kind).toBe("result");
    if (last.kind !== "result" || last.result.kind !== "single") throw new Error("no report");
    expect(last.result.report.type).toBe("nim_template");
    expect(last.result.report.random.games).toBe(40);
  }, 60_000);

  it("解析の依頼の誤りは 400、知らないゲームはエラーの行", async () => {
    expect((await fetch(`${server.url}/__uge/analyze`, { method: "POST", body: "{" })).status).toBe(
      400,
    );
    const res = await fetch(`${server.url}/__uge/analyze`, {
      method: "POST",
      body: JSON.stringify({ type: "nope", config: {} }),
    });
    const message = JSON.parse((await res.text()).trim()) as DevAnalysisMessage;
    expect(message).toMatchObject({ kind: "error" });
  });
});

describe("ビルドに失敗した拡張機能", () => {
  it("失敗を状態で知らせ、サーバーは止まらない", async () => {
    // 構文の誤りでビルドできない拡張機能
    const broken = join(tmp, "broken-src");
    await mkdir(broken, { recursive: true });
    await writeFile(
      join(broken, "package.json"),
      JSON.stringify({ name: "@test/broken", version: "0.1.0", type: "module", main: "index.ts" }),
    );
    await writeFile(join(broken, "index.ts"), "export default {\n");
    const server = await start(broken, join(tmp, "broken"));
    try {
      const status = await server.rebuild();
      expect(status.state).toBe("error");
      expect(status.error).toBeTruthy();
      expect(status.error).not.toContain(String.fromCharCode(27));
      expect((await fetch(`${server.url}/`)).status).toBe(200);
    } finally {
      await server.close();
    }
  }, 60_000);
});

describe("補助", () => {
  it("ビルドの出力・依存は見張らない", () => {
    expect(isWatchedPath("src/rules.ts")).toBe(true);
    expect(isWatchedPath("node_modules/vue/index.js")).toBe(false);
    expect(isWatchedPath("dist\\index.js")).toBe(false);
    expect(isWatchedPath("my-0.1.0.ugex")).toBe(false);
  });

  it("出力先は拡張機能ごとに決まる", () => {
    expect(defaultDevOutDir("/a/b")).toBe(defaultDevOutDir("/a/b"));
    expect(defaultDevOutDir("/a/b")).not.toBe(defaultDevOutDir("/a/c"));
  });

  it("端末の色を外す", () => {
    const esc = String.fromCharCode(27);
    expect(stripAnsi(`${esc}[31mred${esc}[39m`)).toBe("red");
  });
});
