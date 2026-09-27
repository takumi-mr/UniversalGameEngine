import { expect, test, describe } from "bun:test";
import { GameRegistry } from "@engine/shared/GameRegistry";
import { gameRegistry } from "@engine/extension-host";
import type { AnyGameDefinition } from "@engine/sdk";

const fixture = (over: Partial<AnyGameDefinition> = {}): AnyGameDefinition => ({
  ...gameRegistry.getDefinition("tictactoe")!,
  ...over,
});

describe("GameRegistry", () => {
  test("インストール済みの拡張機能が登録されている", () => {
    const types = gameRegistry.getAllDefinitions().map((d) => d.type);
    expect(types).toContain("tictactoe");
    expect(types).toContain("othello");
    expect(types).toContain("shogi");
  });

  test("getDefinition はゲームの定義を返す", () => {
    const def = gameRegistry.getDefinition("tictactoe");
    expect(def?.name).toBe("Tic Tac Toe");
    expect(def?.version).toBe("1.0.0");
    expect(def?.ruleset).toBeDefined();
    expect(def?.minPlayers).toBe(2);
    expect(def?.maxPlayers).toBe(2);
  });

  test("未登録のゲームは undefined", () => {
    expect(gameRegistry.getDefinition("unknown_game")).toBeUndefined();
  });

  test("同じ type の二重登録・不正な type / version は拒否する", () => {
    const registry = new GameRegistry();
    registry.register(fixture({ type: "a_game" }));
    expect(() => registry.register(fixture({ type: "a_game" }))).toThrow(/already registered/);
    expect(() => registry.register(fixture({ type: "Bad-Type" }))).toThrow(/Invalid game type/);
    expect(() => registry.register(fixture({ type: "b_game", version: "1.0" }))).toThrow(
      /Invalid version/,
    );
  });

  test("allowVersions で同じゲームの別の版を持ち、現行・版の指定・互換のある版で引ける", () => {
    const registry = new GameRegistry();
    registry.register(fixture({ type: "v_game", version: "1.0.0", name: "v1" }));
    registry.register(fixture({ type: "v_game", version: "1.2.0", name: "v1.2" }), {
      allowVersions: true,
      makeCurrent: false,
    });
    registry.register(fixture({ type: "v_game", version: "2.0.0", name: "v2" }), {
      allowVersions: true,
    });

    // 現行は makeCurrent した最後の版。一覧も現行だけ
    expect(registry.getDefinition("v_game")?.name).toBe("v2");
    expect(registry.list().filter((d) => d.type === "v_game")).toHaveLength(1);
    expect(registry.listVersions("v_game").map((d) => d.version)).toEqual([
      "1.0.0",
      "1.2.0",
      "2.0.0",
    ]);

    // ちょうど同じ版 → 互換のある（メジャーが同じ）もののうち最新 → 無ければ undefined
    expect(registry.resolveDefinition("v_game", "1.0.0")?.name).toBe("v1");
    expect(registry.resolveDefinition("v_game", "1.1.0")?.name).toBe("v1.2");
    expect(registry.resolveDefinition("v_game", "2.3.0")?.name).toBe("v2");
    expect(registry.resolveDefinition("v_game", "3.0.0")).toBeUndefined();
    expect(registry.resolveDefinition("v_game", undefined)?.name).toBe("v2");

    registry.setCurrentVersion("v_game", "1.0.0");
    expect(registry.getDefinition("v_game")?.name).toBe("v1");
    // 互換のある版があれば現行を優先する
    expect(registry.resolveDefinition("v_game", "1.1.0")?.name).toBe("v1");
    expect(() => registry.setCurrentVersion("v_game", "9.0.0")).toThrow(/not registered/);
  });

  test("同じ版を allowVersions で登録すると置き換える", () => {
    const registry = new GameRegistry();
    registry.register(fixture({ type: "r_game", version: "1.0.0", name: "old" }));
    registry.register(fixture({ type: "r_game", version: "1.0.0", name: "new" }), {
      allowVersions: true,
    });
    expect(registry.listVersions("r_game").map((d) => d.name)).toEqual(["new"]);
  });
});
