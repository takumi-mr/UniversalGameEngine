// electron/appProtocol.ts
//
// 本番ビルドの画面（dist/）は file:// ではなく app://bundle/ で配る。file:// だとパスが index.html のファイルパスになり
// ルーター（history モード）がどのルートにも当たらず、`/sounds/...` `/assets/...` のようなルート絶対パスの
// 静的ファイル（SDK の契約）も file:///C:/sounds/... を指してしまう。
// Electron に依存しない部分（要求 URL → 返すファイル）をここに置き、単体テストする（appProtocol.test.ts）
import path from "node:path";

export const APP_SCHEME = "app";
export const APP_URL = `${APP_SCHEME}://bundle/`;

/** 返すファイル（dist の中）か、404 */
export type AppRequestTarget = { file: string } | { notFound: true };

/**
 * app://bundle/<path> → dist/<path>。無いパスは、拡張子があれば 404、無ければ SPA のルートとして index.html。
 * dist の外を指すパス（%2e%2e など）は返さない
 */
export function resolveAppRequest(
  distDir: string,
  requestUrl: string,
  isFile: (file: string) => boolean,
): AppRequestTarget {
  const { pathname } = new URL(requestUrl);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { notFound: true };
  }
  const root = path.resolve(distDir);
  const file = path.join(root, decoded);
  const inside = file.startsWith(root + path.sep);
  if (inside && isFile(file)) return { file };
  if (!inside || path.extname(decoded)) return { notFound: true };
  return { file: path.join(root, "index.html") };
}
