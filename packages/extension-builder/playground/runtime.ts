// packages/extension-builder/playground/runtime.ts
//
// プレイグラウンドがビルドされたバンドル（/bundle/...）を読み込む。バンドル（形式 2）のブラウザ向けのエントリは SDK・Vue などを
// すべて含むので、共有モジュールは渡さない（ホストの盤面の iframe と同じ）。loadExtensionBundle で検査して読む。
// 作者自身のコードなので、ホストと違ってページの中でそのまま読み込む。
import { loadExtensionBundle } from "@engine/sdk/extension/loader";
import type { AnyGameExtension, GameMessages } from "@engine/sdk/ui";
import type { DevBuildStatus } from "@engine/extension-builder/dev";

/** 開発サーバーが配るビルドの状態 */
export type { DevBuildStatus };

/** n 回目のビルドのバンドルを読み込む（エントリにビルド番号を付けて、ブラウザのモジュールのキャッシュを避ける） */
export async function loadBundle(build: number): Promise<AnyGameExtension[]> {
  const manifest: unknown = await (await fetch(`/bundle/manifest.json?b=${build}`)).json();
  const loaded = await loadExtensionBundle<AnyGameExtension>({
    manifest,
    target: "browser",
    // 遅延チャンクはファイル名にハッシュが入るので、エントリだけ番号を付ければ新しい中身が読まれる
    importEntry: (path) => import(/* @vite-ignore */ `/bundle/${path}?b=${build}`),
  });
  // 画面のスタイル（manifest.styles）はホストと同じく <link> で読み込む。
  // ビルドし直したときは、新しいスタイルを読み込んでから前のビルドのものを外す（盤面がちらつかないように）
  const previous = [...document.querySelectorAll<HTMLLinkElement>("link[data-uge-bundle]")];
  await Promise.all(
    (loaded.manifest.styles ?? []).map(
      (style) =>
        new Promise<void>((done) => {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = `/bundle/${style}?b=${build}`;
          link.dataset.ugeBundle = String(build);
          link.onload = () => done();
          link.onerror = () => done();
          document.head.appendChild(link);
        }),
    ),
  );
  for (const link of previous) link.remove();
  return loaded.extensions;
}

/** 拡張機能の文言（ホストと同じく、そのロケールが無ければ en、文言を持たなければ定義の name など） */
export function messagesOf(ext: AnyGameExtension, locale: string): GameMessages {
  const messages = ext.ui?.messages as Record<string, GameMessages | undefined> | undefined;
  return (
    messages?.[locale] ??
    messages?.en ?? {
      name: ext.name,
      description: ext.description,
      ...(ext.rules ? { rules: ext.rules } : {}),
    }
  );
}

/** 開発サーバーからビルドの状態を受け取る */
export function subscribeBuildStatus(onStatus: (status: DevBuildStatus) => void): () => void {
  const source = new EventSource("/__uge/events");
  source.onmessage = (event) => onStatus(JSON.parse(event.data) as DevBuildStatus);
  return () => source.close();
}
