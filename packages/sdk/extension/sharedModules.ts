// packages/sdk/extension/sharedModules.ts
//
// ビルド済みの拡張機能（バンドル）に、ホストの SDK・ライブラリを渡す窓口（globalThis.__UGE_SHARED__）。
// バンドルの `import ... from "vue"` はビルダーが `await globalThis.__UGE_SHARED__.import("vue")` に書き換えてあるので、
// 読み込む側（ホスト・ビルダー）はバンドルを読み込む前に installSharedModules でモジュールを置いておく。
// どのモジュールを渡すかは読み込む側が決める（ホストの core は @engine/extension-host/sharedModules の coreSharedModules、
// フロントはそれに Vue・three などを足す。ビルダーは自分が同梱した SDK と zod を渡す）。
import {
  SHARED_MODULES_GLOBAL,
  type SharedModuleId,
  type SharedModuleRegistry,
} from "@engine/sdk/extension/bundle";

export type SharedModuleLoaders = Partial<Record<SharedModuleId, () => Promise<unknown>>>;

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
