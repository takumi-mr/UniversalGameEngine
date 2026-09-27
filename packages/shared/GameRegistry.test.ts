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
});
