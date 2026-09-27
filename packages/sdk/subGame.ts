// packages/sdk/subGame.ts
//
// サブゲーム（入れ子のルールセット）を type 名から解決する窓口。ホストが提供するサービス。
// 他のゲームを種目として遊ぶメタ系の拡張機能（Decathlon 等）は、ゲームレジストリを直接見ずにこれだけに依存する。
// ホスト（ゲームレジストリ）が起動時に setSubGameResolver でリゾルバを登録する。
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk/GameRules";

/** 具体的な State / Action 型を消した（レジストリ経由で扱う）ルールセット */
export type AnyRuleset = GameRuleset<BaseGameState, BaseGameAction>;

export interface SubGameDefinition {
  type: string;
  name: string;
  ruleset: AnyRuleset;
  minPlayers: number;
  maxPlayers: number;
}

type Resolver = (type: string) => SubGameDefinition | undefined;

let resolver: Resolver | null = null;

export function setSubGameResolver(fn: Resolver): void {
  resolver = fn;
}

export function resolveSubGame(type: string): SubGameDefinition | undefined {
  if (!resolver) {
    throw new Error(
      "Sub-game resolver is not set. The host must register games (setSubGameResolver) first.",
    );
  }
  return resolver(type);
}
