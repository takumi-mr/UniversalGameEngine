// packages/extension-host/sharedModules.ts
//
// ビルド済みの拡張機能（バンドル）に、ホストの SDK・ライブラリを渡す窓口（globalThis.__UGE_SHARED__）。
// バンドルの `import ... from "vue"` はビルダーが `await globalThis.__UGE_SHARED__.import("vue")` に書き換えてあるので、
// ホストはバンドルを読み込む前に installSharedModules でモジュールを置いておく。
// ここにあるのは Vue を使わない core（バックエンド・AI ワーカー・ビルダーの検証でも使える）だけで、
// フロントは Vue・three などを足して渡す（apps/frontend/src/extensionBundles/sharedModules.ts）。
import {
  SHARED_MODULES_GLOBAL,
  type SharedModuleId,
  type SharedModuleRegistry,
} from "@engine/sdk/extension/bundle";

export type SharedModuleLoaders = Partial<Record<SharedModuleId, () => Promise<unknown>>>;

/** どのホストでも提供するモジュール（Vue に依存しない） */
export const coreSharedModules: SharedModuleLoaders = {
  "@engine/sdk": () => import("@engine/sdk"),
  "@engine/sdk/extension/bundle": () => import("@engine/sdk/extension/bundle"),
  "@engine/sdk/helpers/ScenarioEngine": () => import("@engine/sdk/helpers/ScenarioEngine"),
  "@engine/sdk/prediction": () => import("@engine/sdk/prediction"),
  "@engine/sdk/ui/GameUI": () => import("@engine/sdk/ui/GameUI"),
  "@engine/sdk/ui/board": () => import("@engine/sdk/ui/board"),
  zod: () => import("zod"),
};

const provided: SharedModuleLoaders = {};

/**
 * バンドルに渡すモジュールを置く（何度呼んでもよく、後から足したものが追加・上書きされる）。
 * 置いていないモジュールをバンドルが import すると、どのモジュールが足りないかを示すエラーで読み込みが失敗する
 */
export function installSharedModules(loaders: SharedModuleLoaders): void {
  Object.assign(provided, loaders);
  const registry: SharedModuleRegistry = {
    import(id: string) {
      const load = (provided as Record<string, (() => Promise<unknown>) | undefined>)[id];
      if (!load) {
        return Promise.reject(
          new Error(`[extension] This host does not provide "${id}" to extensions`),
        );
      }
      return load();
    },
  };
  (globalThis as Record<string, unknown>)[SHARED_MODULES_GLOBAL] = registry;
}
