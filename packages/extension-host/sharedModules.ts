// packages/extension-host/sharedModules.ts
//
// ホストがビルド済みの拡張機能（バンドル）に渡すモジュールのうち、Vue を使わない core（バックエンド・AI ワーカーでも使える）。
// 窓口の仕組み（installSharedModules）は SDK の @engine/sdk/extension/sharedModules にある。
// フロントはこれに Vue・three などを足して渡す（apps/frontend/src/extensionBundles/sharedModules.ts）。
import type { SharedModuleLoaders } from "@engine/sdk/extension/sharedModules";

export {
  installSharedModules,
  type SharedModuleLoaders,
} from "@engine/sdk/extension/sharedModules";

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
