// packages/extension-builder/dev.ts
//
// uge-ext dev: 拡張機能を手元で遊びながら作るための開発サーバー。ホスト（バックエンド・フロント）は要らない。
//   1. 拡張機能をビルドし（uge-ext build と同じ。出力は一時ディレクトリ）、ファイルが変わるたびにビルドし直す
//   2. プレイグラウンド（playground/。ビルド済みの静的ページ）と、ビルドしたバンドル（/bundle/...）を配る
//   3. ビルドの結果・適合性テスト（uge-ext check と同じ）の結果を Server-Sent Events（/__uge/events）で知らせる
//   4. ゲームの解析（uge-ext analyze と同じ。POST /__uge/analyze）を、ホストのサーバーと同じく server/ のバンドルで走らせ、
//      進み具合と報告を 1 行 1 つの JSON（NDJSON）で返す。重いので 1 本ずつで、新しい依頼が来たら前のものを止める
// プレイグラウンドはブラウザの中でエンジンを動かし、ホストと同じ方法でバンドルを読み込んで盤面を載せる
// （共有モジュールの窓口・loadExtensionBundle）。ビルドし直すと、ページはそのままで新しいバンドルを同じ経路で読み込み直し、それまでの手を指し直して局面を戻す。
import { createHash } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, relative, resolve, sep } from "node:path";
import { buildExtension } from "@engine/extension-builder/build";
import { checkBundle, loadServerExtensions } from "@engine/extension-builder/check";
import {
  runAnalysis,
  type AnalyzeRequest,
  type AnalyzeResult,
} from "@engine/extension-builder/analyze";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { AnalysisAbortedError, type AnalysisProgress } from "@engine/shared/analysis/gameAnalysis";
import type { ConformanceReport } from "@engine/shared/conformance/gameConformance";

export interface DevServerOptions {
  /** 拡張機能のディレクトリ（package.json がある場所） */
  root: string;
  /** プレイグラウンド（ビルド済みの静的ページ）のディレクトリ */
  playgroundDir: string;
  /** 待ち受けるポート。既定 5170（0 なら空いているポート） */
  port?: number;
  /** 待ち受けるホスト。既定 127.0.0.1 */
  host?: string;
  /** ビルドの出力先。既定は OS の一時ディレクトリの下（拡張機能ごと） */
  outDir?: string;
  /** ファイルの変更を見張る。既定 true */
  watch?: boolean;
  /** ビルドの後に適合性テストを走らせる。既定 true */
  check?: boolean;
  /** ログの出力先。既定 console.log */
  log?: (message: string) => void;
}

/** プレイグラウンドに知らせるビルドの状態 */
export interface DevBuildStatus {
  /** 何回目のビルドか（1 始まり）。プレイグラウンドはこれでバンドルの読み込みし直しを判断する */
  build: number;
  state: "building" | "ok" | "error";
  /** 失敗したときのメッセージ */
  error?: string;
  /** ビルドにかかった時間（ms） */
  ms?: number;
  /** 適合性テストの結果（終わったら入る） */
  checks?: ConformanceReport[];
}

/** POST /__uge/analyze が返す行（NDJSON） */
export type DevAnalysisMessage =
  | ({ kind: "progress" } & AnalysisProgress)
  | { kind: "result"; build: number; result: AnalyzeResult }
  | { kind: "error"; message: string };

/** 解析の依頼の大きさの上限 */
const ANALYZE_BODY_LIMIT = 64 * 1024;

async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > limit) throw new Error("The request is too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface DevServer {
  url: string;
  status(): DevBuildStatus;
  /** 1 回ビルドする（見張りを止めたテストから呼ぶ） */
  rebuild(): Promise<DevBuildStatus>;
  close(): Promise<void>;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".eot": "application/vnd.ms-fontobject",
};

/** 端末の色などのエスケープ（ESC [ ... m）を外す。ESC は文字コードから作る（正規表現に制御文字を書かない） */
const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");
export const stripAnsi = (text: string): string => text.replace(ANSI_PATTERN, "");

/** 見張らない場所（ビルドの出力・依存・VCS） */
const IGNORED_SEGMENTS = new Set(["node_modules", "dist", ".git", ".uge-dev"]);

export const isWatchedPath = (path: string): boolean => {
  const parts = path.split(/[\\/]/);
  if (parts.some((p) => IGNORED_SEGMENTS.has(p))) return false;
  return !path.endsWith(".ugex") && !path.endsWith("~");
};

/** 拡張機能ごとの既定の出力先（OS の一時ディレクトリ。作者のプロジェクトを汚さない） */
export const defaultDevOutDir = (root: string): string =>
  join(tmpdir(), "uge-dev", createHash("sha256").update(resolve(root)).digest("hex").slice(0, 16));

/** 見張るファイルの「更新時刻:大きさ」（読んだだけの通知を変更と見分けるため） */
async function snapshotFiles(root: string): Promise<Map<string, string>> {
  const seen = new Map<string, string>();
  const entries = await readdir(root, { withFileTypes: true, recursive: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    if (!isWatchedPath(relative(root, file))) continue;
    try {
      const info = await stat(file);
      seen.set(file, `${info.mtimeMs}:${info.size}`);
    } catch {
      // 調べている間に消えたファイルは、次の通知で扱う
    }
  }
  return seen;
}

/** base の下にあるファイルだけを返す（../ で外に出られないように） */
function safeJoin(base: string, urlPath: string): string | null {
  const decoded = decodeURIComponent(urlPath);
  const target = normalize(join(base, decoded));
  const rel = relative(base, target);
  if (rel.startsWith("..") || rel.split(sep).includes("..")) return null;
  return target;
}

async function sendFile(res: ServerResponse, file: string): Promise<boolean> {
  try {
    const info = await stat(file);
    if (!info.isFile()) return false;
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      // ビルドし直したバンドルを必ず読み直させる
      "Cache-Control": "no-store",
    });
    res.end(body);
    return true;
  } catch {
    return false;
  }
}

export async function startDevServer(options: DevServerOptions): Promise<DevServer> {
  const root = resolve(options.root);
  const outDir = options.outDir ?? defaultDevOutDir(root);
  const log = options.log ?? ((m: string) => console.log(m));
  const runCheck = options.check !== false;

  let status: DevBuildStatus = { build: 0, state: "building" };
  const clients = new Set<ServerResponse>();
  const broadcast = () => {
    const payload = `data: ${JSON.stringify(status)}\n\n`;
    for (const client of clients) client.write(payload);
  };

  // ビルドは 1 本ずつ。ビルド中に変更があれば、終わった後にもう 1 回だけ走らせる
  let running: Promise<DevBuildStatus> | null = null;
  let pending = false;
  const buildOnce = async (): Promise<DevBuildStatus> => {
    const build = status.build + 1;
    status = { build, state: "building" };
    broadcast();
    const started = Date.now();
    try {
      await buildExtension({ root, outDir });
      status = { build, state: "ok", ms: Date.now() - started };
      log(`✅ build #${build} (${status.ms} ms)`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // 端末向けの色（ANSI のエスケープ）は画面に出すときには外す
      status = { build, state: "error", error: stripAnsi(message), ms: Date.now() - started };
      log(`❌ build #${build} failed:\n${message}`);
    }
    broadcast();
    if (status.state === "ok" && runCheck) {
      try {
        const checks = await checkBundle(outDir);
        // 走っている間に次のビルドが始まっていたら、古い結果は捨てる
        if (status.build === build) {
          status = { ...status, checks };
          broadcast();
          const failed = checks.filter((r) => !r.ok);
          log(
            failed.length === 0
              ? "   ✓ conformance checks passed"
              : `   ✗ conformance checks failed: ${failed.map((r) => r.type).join(", ")}`,
          );
        }
      } catch (err) {
        log(`   ✗ conformance checks could not run: ${err instanceof Error ? err.message : err}`);
      }
    }
    return status;
  };
  const rebuild = async (): Promise<DevBuildStatus> => {
    if (running) {
      pending = true;
      return running;
    }
    running = (async () => {
      let result = await buildOnce();
      while (pending) {
        pending = false;
        result = await buildOnce();
      }
      return result;
    })();
    try {
      return await running;
    } finally {
      running = null;
    }
  };

  // 解析（1 本ずつ）。読み込んだゲームはビルドごとに使い回す
  let analysis: AbortController | null = null;
  let analysisGames: { build: number; list: AnyGameExtension[] } | null = null;
  const analyze = async (req: IncomingMessage, res: ServerResponse) => {
    if (status.state !== "ok") {
      res.writeHead(409, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "The extension is not built yet" }));
      return;
    }
    let request: AnalyzeRequest;
    try {
      request = JSON.parse(await readBody(req, ANALYZE_BODY_LIMIT)) as AnalyzeRequest;
      if (!request || typeof request !== "object" || typeof request.config !== "object") {
        throw new Error("config is required");
      }
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      return;
    }
    analysis?.abort();
    const controller = new AbortController();
    analysis = controller;
    res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
    // 画面が止めた（fetch を中断した・ページを閉じた）ら解析も止める
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });
    const send = (message: DevAnalysisMessage) => res.write(`${JSON.stringify(message)}\n`);
    const build = status.build;
    let lastProgress = 0;
    try {
      if (analysisGames?.build !== build) {
        analysisGames = { build, list: await loadServerExtensions(outDir) };
      }
      const result = await runAnalysis(analysisGames.list, request, {
        signal: controller.signal,
        onProgress: (progress) => {
          // 細かく送りすぎない
          const now = Date.now();
          if (now - lastProgress < 100) return;
          lastProgress = now;
          send({ kind: "progress", ...progress });
        },
      });
      send({ kind: "result", build, result });
    } catch (err) {
      if (!(err instanceof AnalysisAbortedError)) {
        send({ kind: "error", message: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      if (analysis === controller) analysis = null;
      res.end();
    }
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (path === "/__uge/analyze" && req.method === "POST") {
      await analyze(req, res);
      return;
    }
    if (path === "/__uge/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify(status)}\n\n`);
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (path === "/__uge/status") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(status));
      return;
    }
    if (path.startsWith("/bundle/")) {
      const file = safeJoin(outDir, path.slice("/bundle/".length));
      if (file && (await sendFile(res, file))) return;
      res.writeHead(404).end("Not found");
      return;
    }
    // プレイグラウンド（無いパスは index.html。ページの中で画面を切り替えるので）
    const file = safeJoin(options.playgroundDir, path === "/" ? "index.html" : path.slice(1));
    if (file && (await sendFile(res, file))) return;
    if (await sendFile(res, join(options.playgroundDir, "index.html"))) return;
    res.writeHead(404).end("Not found");
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      res.writeHead(500).end(String(err));
    });
  });
  const host = options.host ?? "127.0.0.1";
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(options.port ?? 5170, host, () => done());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : (options.port ?? 5170);
  const url = `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`;

  let watcher: FSWatcher | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (options.watch !== false) {
    // 中身が変わったファイルだけでビルドし直す。OS によっては読んだだけ（ビルドが画像を読むなど）でも
    // 変更の通知が来るので、更新時刻と大きさが前と同じなら無視する
    const seen = await snapshotFiles(root);
    watcher = watch(root, { recursive: true }, (_event, filename) => {
      if (!filename || !isWatchedPath(String(filename))) return;
      const file = join(root, String(filename));
      void stat(file)
        .then((info) => (info.isFile() ? `${info.mtimeMs}:${info.size}` : null))
        .catch(() => "deleted")
        .then((signature) => {
          if (signature === null || seen.get(file) === signature) return;
          seen.set(file, signature);
          if (timer) clearTimeout(timer);
          // 保存がまとめて起きる（エディタの一時ファイルなど）ので少し待つ
          timer = setTimeout(() => {
            log(`↻ ${filename} changed`);
            void rebuild();
          }, 150);
        });
    });
  }

  // 最初のビルドは待たない（サーバーはすぐ開き、プレイグラウンドは「ビルド中」を出す）
  void rebuild();

  return {
    url,
    status: () => status,
    rebuild,
    close: async () => {
      analysis?.abort();
      watcher?.close();
      if (timer) clearTimeout(timer);
      for (const client of clients) client.end();
      clients.clear();
      await running?.catch(() => undefined);
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
