// apps/frontend/src/gameHost.ts
//
// 盤面コンポーネント（拡張機能）に提供するホストのサービス（@engine/sdk/ui の GameHost）。
// 拡張機能はエンジンの実装を import しないので、ローカルのエンジンはここで作って渡す。
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import type { GameHost } from "@engine/sdk/ui";

export const gameHost: GameHost = {
  createLocalEngine: (ruleset, options = {}) => new UniversalEngine(ruleset, options),
};
