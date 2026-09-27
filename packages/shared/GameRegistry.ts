// packages/shared/GameRegistry.ts
//
// ホストのゲームレジストリ。ゲームはエンジンの拡張機能（`extensions/*`、@engine/sdk の GameDefinition）で、
// エンジン自身はゲームを 1 つも持たない。インストール済みの拡張機能は @engine/extension-host が起動時に登録するので、
// アプリ・テストは `@engine/extension-host` から gameRegistry を import する（ここを直接 import すると空のことがある）。
import {
  parseRulesVersion,
  setSubGameResolver,
  type AnyGameDefinition,
  type BaseGameAction,
  type BaseGameState,
  type GameDefinition,
} from "@engine/sdk";

/** ゲームタイプの書式: 小文字スネークケース */
const GAME_TYPE_PATTERN = /^[a-z][a-z0-9_]*$/;

export class GameRegistry {
  private games = new Map<string, AnyGameDefinition>();

  /**
   * ゲームを登録する。type の書式・version（semver）が不正なもの、同じ type の二重登録は拒否する
   * （別の拡張機能が同じ type を名乗ると、部屋・リプレイがどちらのルールで動くか分からなくなるため）
   */
  register<TState extends BaseGameState, TAction extends BaseGameAction>(
    def: GameDefinition<TState, TAction>,
  ): void {
    if (!GAME_TYPE_PATTERN.test(def.type)) {
      throw new Error(`[GameRegistry] Invalid game type "${def.type}" (use lower_snake_case)`);
    }
    if (!parseRulesVersion(def.version)) {
      throw new Error(`[GameRegistry] Invalid version "${def.version}" for ${def.type} (semver)`);
    }
    if (this.games.has(def.type)) {
      throw new Error(`[GameRegistry] Game type "${def.type}" is already registered`);
    }
    // 型ごとに異なるルールセットを 1 つの Map に入れるため、ここで型を消す
    this.games.set(def.type, def as unknown as AnyGameDefinition);
  }

  getDefinition(type: string): AnyGameDefinition | undefined {
    return this.games.get(type);
  }

  /** 登録済みの全ゲーム（登録順） */
  list(): AnyGameDefinition[] {
    return Array.from(this.games.values());
  }

  getAllDefinitions() {
    return this.list().map((g) => ({
      type: g.type,
      version: g.version,
      name: g.name,
      description: g.description,
      emoji: g.emoji,
      minPlayers: g.minPlayers,
      maxPlayers: g.maxPlayers,
    }));
  }
}

export const gameRegistry = new GameRegistry();

// メタ系の拡張機能（Decathlon 等）がサブゲームを type 名から引けるようにする
setSubGameResolver((type) => gameRegistry.getDefinition(type));
