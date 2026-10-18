// apps/frontend/public/runtime-config.js
//
// 実行時の設定。index.html がモジュールより先に普通のスクリプトとして読む（CSP でインラインのスクリプトは使えないため）。
// 普段（ブラウザ版・Electron）は何もしない。デスクトップ版のオフラインモードを LAN に公開したときは、ホストのサーバーが
// このファイルの代わりに `globalThis.__UGE_RUNTIME_CONFIG__ = { apiBaseUrl: location.origin, lan: true }` を返し
// （apps/backend/routes/site.ts）、src/config.ts が接続先をこのページのオリジンにする。
