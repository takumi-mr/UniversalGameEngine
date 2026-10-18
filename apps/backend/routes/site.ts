// apps/backend/routes/site.ts
//
// 画面（apps/frontend のビルド dist/）をこのサーバーから配る（STATIC_DIR を設定したときだけ）。
// デスクトップ版のオフラインモードで「LAN に公開」したとき、他の PC がブラウザでホストの URL を開くだけで遊べるように。
//
// - dist にあるファイル（/assets/...・/sounds/... など）はそのまま返す
// - 画面のルート（/rooms/<type>・/game/<type>/<id> など）は API と同じパスがあるので、ブラウザのページの移動
//   （Accept に text/html を含む GET）にだけ index.html を返す。fetch（Accept: */* や application/json）は API に回す
// - /runtime-config.js は「接続先 = このページのオリジン」を画面に渡す（index.html がモジュールより先に読む。
//   ビルド時の VITE_API_BASE_URL はオンラインのサーバーを指しているため。apps/frontend/src/config.ts）
import express, { type RequestHandler, type Router } from "express";
import { join, resolve } from "node:path";

/** 画面に渡す実行時の設定（apps/frontend/public/runtime-config.js の上書き） */
export const RUNTIME_CONFIG_SCRIPT =
  "globalThis.__UGE_RUNTIME_CONFIG__ = { apiBaseUrl: location.origin, lan: true };\n";

/** ブラウザのページの移動か（fetch は既定で Accept: *\/* なので API に回る） */
const isNavigation: (accept: string | undefined) => boolean = (accept) =>
  !!accept && accept.includes("text/html");

export function siteRouter(staticDir: string): Router {
  const root = resolve(staticDir);
  const router = express.Router();

  router.get("/runtime-config.js", (_req, res) => {
    res.type("application/javascript").set("Cache-Control", "no-store").send(RUNTIME_CONFIG_SCRIPT);
  });

  // index.html は下の SPA の扱いで返す（"/" で直接返すと、ページの移動でない要求にも返してしまうため）
  router.use(express.static(root, { index: false, fallthrough: true }));

  const spaFallback: RequestHandler = (req, res, next) => {
    if ((req.method !== "GET" && req.method !== "HEAD") || !isNavigation(req.headers.accept)) {
      next();
      return;
    }
    // index.html はビルドごとに中身（チャンクの名前）が変わるので、覚えさせない
    res.set("Cache-Control", "no-cache").sendFile(join(root, "index.html"));
  };
  router.use(spaFallback);
  return router;
}
