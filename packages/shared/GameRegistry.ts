// packages/shared/GameRegistry.ts
//
// ホストのゲームレジストリ。ゲームはエンジンの拡張機能（`extensions/*`、@engine/sdk の GameDefinition）で、
// エンジン自身はゲームを 1 つも持たない。インストール済みの拡張機能は @engine/extension-host が起動時に登録するので、
// アプリ・テストは `@engine/extension-host` から gameRegistry を import する（ここを直接 import すると空のことがある）。
//
// 1 つのゲーム（type）はルールのバージョン（GameDefinition.version）ごとに複数の定義を持てる（拡張機能の更新）。
// そのうち 1 つが「現行」で、新しい部屋・ゲーム一覧は現行を使う（getDefinition / list）。
// 作成済みの部屋・リプレイは記録されたバージョンに合う定義を使う（resolveDefinition）。
import {
  compareRulesVersions,
  isRulesVersionCompatible,
  parseRulesVersion,
  setSubGameResolver,
  type AnyGameDefinition,
  type BaseGameAction,
  type BaseGameState,
  type GameDefinition,
} from "@engine/sdk";

/** ゲームタイプの書式: 小文字スネークケース */
const GAME_TYPE_PATTERN = /^[a-z][a-z0-9_]*$/;

export interface RegisterOptions {
  /**
   * 同じ type の別のバージョンが登録済みでも受け付ける（拡張機能の更新）。
   * 同じ type・同じバージョンの定義は置き換える（ルールのバージョンを変えない画面・文言だけの更新）。
   * false なら同じ type の二重登録を拒否する
   */
  allowVersions?: boolean;
  /** 登録した定義をそのゲームの現行にする（既定 true。最初の登録は常に現行） */
  makeCurrent?: boolean;
}

export class GameRegistry {
  /** type → バージョン → 定義 */
  private games = new Map<string, Map<string, AnyGameDefinition>>();
  /** type → 現行のバージョン */
  private current = new Map<string, string>();

  /**
   * ゲームを登録する。type の書式・version（semver）が不正なもの、allowVersions なしの同じ type の二重登録は拒否する
   * （別の拡張機能が同じ type を名乗ると、部屋・リプレイがどちらのルールで動くか分からなくなるため。
   * 同じ拡張機能の別のバージョンかどうかはホストが確かめてから allowVersions を付ける）
   */
  register<TState extends BaseGameState, TAction extends BaseGameAction>(
    def: GameDefinition<TState, TAction>,
    options: RegisterOptions = {},
  ): void {
    if (!GAME_TYPE_PATTERN.test(def.type)) {
      throw new Error(`[GameRegistry] Invalid game type "${def.type}" (use lower_snake_case)`);
    }
    if (!parseRulesVersion(def.version)) {
      throw new Error(`[GameRegistry] Invalid version "${def.version}" for ${def.type} (semver)`);
    }
    const versions = this.games.get(def.type);
    if (versions && !options.allowVersions) {
      throw new Error(`[GameRegistry] Game type "${def.type}" is already registered`);
    }
    // 型ごとに異なるルールセットを 1 つの Map に入れるため、ここで型を消す
    const erased = def as unknown as AnyGameDefinition;
    if (versions) {
      versions.set(def.version, erased);
    } else {
      this.games.set(def.type, new Map([[def.version, erased]]));
    }
    if (!this.current.has(def.type) || (options.makeCurrent ?? true)) {
      this.current.set(def.type, def.version);
    }
  }

  /** 現行の定義（新しい部屋・ゲーム一覧に使う） */
  getDefinition(type: string): AnyGameDefinition | undefined {
    const version = this.current.get(type);
    return version === undefined ? undefined : this.games.get(type)?.get(version);
  }

  /** ちょうどそのバージョンの定義 */
  getDefinitionVersion(type: string, version: string): AnyGameDefinition | undefined {
    return this.games.get(type)?.get(version);
  }

  /**
   * 記録されたバージョン（部屋・リプレイ）を動かす定義。
   * ちょうど同じバージョン → 互換のある（メジャーが同じ）もののうち現行 → そのうち最新、の順に選ぶ。
   * recorded が無ければ現行。互換のあるものが無ければ undefined
   */
  resolveDefinition(type: string, recorded: string | undefined): AnyGameDefinition | undefined {
    if (recorded === undefined) return this.getDefinition(type);
    const exact = this.getDefinitionVersion(type, recorded);
    if (exact) return exact;
    const current = this.getDefinition(type);
    if (current && isRulesVersionCompatible(recorded, current.version)) return current;
    return this.listVersions(type)
      .filter((def) => isRulesVersionCompatible(recorded, def.version))
      .at(-1);
  }

  /** そのゲームの登録済みの全バージョン（古い順） */
  listVersions(type: string): AnyGameDefinition[] {
    return [...(this.games.get(type)?.values() ?? [])].sort((a, b) =>
      compareRulesVersions(a.version, b.version),
    );
  }

  /** そのゲームの現行を切り替える（登録済みのバージョンでなければ例外） */
  setCurrentVersion(type: string, version: string): void {
    if (!this.games.get(type)?.has(version)) {
      throw new Error(`[GameRegistry] ${type}@${version} is not registered`);
    }
    this.current.set(type, version);
  }

  /**
   * そのバージョンの定義を外す（拡張機能の版を止めたとき）。現行だったら、残りのうち最新を現行にする。
   * 残りが無ければそのゲームごと外す。外したら true
   */
  unregister(type: string, version: string): boolean {
    const versions = this.games.get(type);
    if (!versions?.delete(version)) return false;
    if (versions.size === 0) {
      this.games.delete(type);
      this.current.delete(type);
    } else if (this.current.get(type) === version) {
      this.current.set(type, this.listVersions(type).at(-1)!.version);
    }
    return true;
  }

  /** 登録済みの全ゲームの現行の定義（登録順） */
  list(): AnyGameDefinition[] {
    return [...this.games.keys()].map((type) => this.getDefinition(type)!);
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
