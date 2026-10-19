// packages/sdk/vue/gameHost.ts
//
// Vue の盤面コンポーネントからホストのサービス（GameHost。契約は @engine/sdk/ui/board）を取り出す。
// defineVueBoard が盤面のアプリに provideGameHost するので、コンポーネントは useGameHost() で受け取れる。
import { inject, type App, type InjectionKey } from "vue";
import type { GameHost } from "@engine/sdk/ui/board";

export type { GameHost };

export const GAME_HOST_KEY: InjectionKey<GameHost> = Symbol("uge:game-host");

/** アプリにサービスを登録する（defineVueBoard が盤面のアプリに対して呼ぶ） */
export function provideGameHost(app: App, host: GameHost): void {
  app.provide(GAME_HOST_KEY, host);
}

/** 盤面コンポーネント側: ホストのサービスを取り出す。setup の中で呼ぶ */
export function useGameHost(): GameHost {
  const host = inject(GAME_HOST_KEY, null);
  if (!host) {
    throw new Error("[useGameHost] The host has not provided GameHost (provideGameHost).");
  }
  return host;
}
