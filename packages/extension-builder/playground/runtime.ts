// packages/extension-builder/playground/runtime.ts
//
// プレイグラウンドがビルドされたバンドル（/bundle/...）を読み込む。ホストのフロントと同じ方法:
// 共有モジュール（SDK・Vue・i18n・Vuetify・three・React・zod）をこのページの実体で渡し、loadExtensionBundle で検査して読む。
import { loadExtensionBundle } from "@engine/sdk/extension/loader";
import {
  installSharedModules,
  type SharedModuleLoaders,
} from "@engine/sdk/extension/sharedModules";
import type { AnyGameExtension, GameMessages } from "@engine/sdk/ui";
import type { DevBuildStatus } from "@engine/extension-builder/dev";

/** ホストのフロント（apps/frontend/src/extensionBundles/sharedModules.ts）と同じものを渡す */
const playgroundSharedModules: SharedModuleLoaders = {
  "@engine/sdk": () => import("@engine/sdk"),
  "@engine/sdk/extension/bundle": () => import("@engine/sdk/extension/bundle"),
  "@engine/sdk/helpers/ScenarioEngine": () => import("@engine/sdk/helpers/ScenarioEngine"),
  "@engine/sdk/prediction": () => import("@engine/sdk/prediction"),
  "@engine/sdk/ui": () => import("@engine/sdk/ui"),
  "@engine/sdk/ui/GameUI": () => import("@engine/sdk/ui/GameUI"),
  "@engine/sdk/ui/board": () => import("@engine/sdk/ui/board"),
  "@engine/sdk/ui/vueBoard": () => import("@engine/sdk/ui/vueBoard"),
  "@engine/sdk/ui/three/BaseThreeUI": () => import("@engine/sdk/ui/three/BaseThreeUI"),
  "@engine/sdk/ui/session": () => import("@engine/sdk/ui/session"),
  "@engine/sdk/react": () => import("@engine/sdk/react"),
  vue: () => import("vue"),
  "vue-i18n": () => import("vue-i18n"),
  vuetify: () => import("vuetify"),
  three: () => import("three"),
  react: () => import("react"),
  "react/jsx-runtime": () => import("react/jsx-runtime"),
  "react-dom": () => import("react-dom"),
  "react-dom/client": () => import("react-dom/client"),
  zod: () => import("zod"),
};

/** 開発サーバーが配るビルドの状態 */
export type { DevBuildStatus };

/** n 回目のビルドのバンドルを読み込む（エントリにビルド番号を付けて、ブラウザのモジュールのキャッシュを避ける） */
export async function loadBundle(build: number): Promise<AnyGameExtension[]> {
  installSharedModules(playgroundSharedModules);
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
