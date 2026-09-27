// packages/extension-builder/sharedModules.ts
//
// ビルダーがビルドしたバンドルを確かめる（サーバー向けのエントリを読む・uge-ext check）ときに渡す共有モジュール。
// ホストのバックエンドと同じ条件（Vue・three は渡さない）にするので、サーバーで読めないバンドルはここで失敗する。
// ビルダーは SDK を同梱しているので、作者のプロジェクトの SDK ではなく同梱したものを渡す。
import type { SharedModuleLoaders } from "@engine/sdk/extension/sharedModules";

export const builderSharedModules: SharedModuleLoaders = {
  "@engine/sdk": () => import("@engine/sdk"),
  "@engine/sdk/extension/bundle": () => import("@engine/sdk/extension/bundle"),
  "@engine/sdk/helpers/ScenarioEngine": () => import("@engine/sdk/helpers/ScenarioEngine"),
  "@engine/sdk/prediction": () => import("@engine/sdk/prediction"),
  "@engine/sdk/ui/GameUI": () => import("@engine/sdk/ui/GameUI"),
  "@engine/sdk/ui/board": () => import("@engine/sdk/ui/board"),
  zod: () => import("zod"),
};
