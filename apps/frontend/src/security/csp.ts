// apps/frontend/src/security/csp.ts
//
// フロントの Content Security Policy（ビルドした index.html と board-frame.html の <meta> に入れる。vite.config.ts の uge-csp）。
// サーバーから読み込む拡張機能のコードは、ページでは動かさない: ルール・文言はサンドボックス（QuickJS の WASM。'wasm-unsafe-eval' が要る）、
// 盤面は別オリジン扱いの iframe（board-frame.html。frame-src 'self'）。それでもページのコード（とライブラリ）に何かあったときのために、
// ブラウザに「どこと通信してよいか」を決めさせ、トークンを fetch・画像・スクリプトで外へ持ち出せないようにする。
//
// 許すのは: このページ（'self'。Electron では app://bundle）、API のサーバー（VITE_API_BASE_URL。HTTP と Socket.io の
// WebSocket、拡張機能のバンドル・画像・音源・3D モデルも API から配る）、Google Fonts（画面のフォント）だけ。
// eval / new Function は許さない（'unsafe-eval' を付けない。'wasm-unsafe-eval' は WebAssembly のコンパイルだけを許す）。インラインのスクリプトも許さない
// （zod は new Function が使えるかを試すので、public/zod-config.js で試させない。riichi の eval はパッチで外してある）。
// スタイルは Vuetify が <style> を差し込むので 'unsafe-inline'（スタイルからトークンは読めない）。
//
// デスクトップ版（Electron）のオフラインモードは、手元のサーバー（electron/offlineServer.ts）が空いているポートで
// 待ち受けるので、ポートはビルドの時点で決まらない。Electron のビルドだけ { localServer: true } で
// 127.0.0.1 の任意のポートも許す（この PC の中だけ。外へは出ない）。
//
// 守れないもの: 画面の移動（location への代入・window.open）での持ち出しは CSP では止まらない。
// <meta> の CSP では frame-ancestors（他のサイトに埋め込ませない）は効かないので、必要ならサーバーのヘッダーで付ける。

const GOOGLE_FONTS_CSS = "https://fonts.googleapis.com";
const GOOGLE_FONTS_FILES = "https://fonts.gstatic.com";

/** API のサーバーのオリジン（http(s)://host:port）と、その WebSocket のオリジン。相対・不正な URL なら undefined */
function apiOrigins(apiBaseUrl: string): { http: string; ws: string } | undefined {
  let url: URL;
  try {
    url = new URL(apiBaseUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  return { http: url.origin, ws: `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}` };
}

/** オフラインモードの手元のサーバー（ポートは起動するたびに決まる） */
const LOCAL_SERVER = { http: "http://127.0.0.1:*", ws: "ws://127.0.0.1:*" };

/**
 * CSP の文字列（ディレクティブを ; で区切ったもの）
 * @param options.localServer 手元のサーバー（127.0.0.1 の任意のポート）も API として許す（Electron のビルド）
 */
export function contentSecurityPolicy(
  apiBaseUrl: string,
  options: { localServer?: boolean } = {},
): string {
  const api = apiOrigins(apiBaseUrl);
  const local = options.localServer ? [LOCAL_SERVER] : [];
  const http = [...(api ? [api.http] : []), ...local.map((o) => o.http)];
  const ws = [...(api ? [api.ws] : []), ...local.map((o) => o.ws)];
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'wasm-unsafe-eval'", ...http],
    "style-src": ["'self'", "'unsafe-inline'", ...http, GOOGLE_FONTS_CSS],
    "font-src": ["'self'", "data:", ...http, GOOGLE_FONTS_FILES],
    "img-src": ["'self'", "data:", "blob:", ...http],
    "media-src": ["'self'", "data:", "blob:", ...http],
    // blob: / data: は手元のデータ（three の GLTFLoader が埋め込みのテクスチャを fetch で読む）。外へは出ない
    "connect-src": ["'self'", "blob:", "data:", ...http, ...ws],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    // 拡張機能の盤面の iframe（board-frame.html。同じ場所から配る）
    "frame-src": ["'self'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
  };
  return serialize(directives);
}

const serialize = (directives: Record<string, string[]>): string =>
  Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");

/**
 * 拡張機能の盤面の iframe（board-frame.html）の CSP。iframe は sandbox で別オリジン扱いなので、ページの Cookie・localStorage・
 * DOM には元々触れない。ここでは「どこから読み込み、どこと通信してよいか」を、自分（'self'。盤面の iframe のページを配る場所）と
 * API のサーバー（バンドルのファイル・画像・音源・3D モデルを配る）だけにする。WebSocket・他の iframe・フォームの送信は許さない
 */
export function boardFrameContentSecurityPolicy(
  apiBaseUrl: string,
  options: { localServer?: boolean } = {},
): string {
  const api = apiOrigins(apiBaseUrl);
  const http = [...(api ? [api.http] : []), ...(options.localServer ? [LOCAL_SERVER.http] : [])];
  return serialize({
    "default-src": ["'none'"],
    "script-src": ["'self'", ...http],
    "style-src": ["'self'", "'unsafe-inline'", ...http],
    "font-src": ["'self'", "data:", ...http],
    "img-src": ["'self'", "data:", "blob:", ...http],
    "media-src": ["'self'", "data:", "blob:", ...http],
    "connect-src": ["'self'", "blob:", "data:", ...http],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "frame-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'none'"],
  });
}
