// packages/sdk/ui/gameHost.ts
//
// ホスト（フロント）が盤面コンポーネントに提供するサービス。
// 拡張機能はエンジンの実装（@engine/shared）を import できないので、ローカルでルールを進めるエンジンが要るとき
// （クライアント側予測など）はホストに作ってもらう。ホストはアプリ全体で provideGameHost する。
import { inject, type App, type InjectionKey } from "vue";
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk/GameRules";
import type { IGameEngine } from "@engine/sdk/GameEngine";

export interface GameHost {
  /**
   * サーバーと同じ仕組みでルールセットを動かすローカルのエンジンを作る。
   * クライアント側予測（`@engine/sdk/prediction` の PredictiveEngine）に渡す
   */
  createLocalEngine<TState extends BaseGameState, TAction extends BaseGameAction>(
    ruleset: GameRuleset<TState, TAction>,
    options?: Record<string, unknown>,
  ): IGameEngine<TState, TAction>;
}

export const GAME_HOST_KEY: InjectionKey<GameHost> = Symbol("uge:game-host");

/** ホスト側: アプリ全体にサービスを登録する（`app.use(...)` の代わりに呼ぶ） */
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
