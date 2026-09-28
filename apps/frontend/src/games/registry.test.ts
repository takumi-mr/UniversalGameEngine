import { describe, it, expect } from "vitest";
import { gameRegistry } from "@engine/extension-host";
import {
  getGameCatalog,
  listGameUIs,
  hasGameBoard,
  hasReplayBoard,
  loadGameBoard,
} from "@/games/registry";
import { gameMessagesFor } from "@/i18n";

// インストール済みの拡張機能から作った画面定義が、ゲームレジストリ・文言とずれていないことを保証する。
describe("listGameUIs", () => {
  const types = Object.keys(listGameUIs());

  it("定義が 1 つ以上ある", () => {
    expect(types.length).toBeGreaterThan(0);
  });

  // メニュー（ゲーム選択・ルーム一覧）は games.<type>.name / description を表示する
  it.each(types.map((t) => [t] as const))("%s は ja / en の名前と説明を持つ", (type) => {
    for (const locale of ["ja", "en"] as const) {
      const entry = gameMessagesFor(locale)[type];
      expect(entry?.name).toBeTruthy();
      expect(entry?.description).toBeTruthy();
    }
  });

  it.each(types.map((t) => [t] as const))("%s は GameRegistry に登録されている", (type) => {
    expect(gameRegistry.getDefinition(type)).toBeDefined();
  });
});

describe("getGameCatalog", () => {
  const gameCatalog = getGameCatalog();
  it("UI 定義があるゲームだけを含み、メタ情報は GameRegistry 由来", () => {
    expect(gameCatalog.map((g) => g.type).sort()).toEqual(Object.keys(listGameUIs()).sort());
    for (const g of gameCatalog) {
      const def = gameRegistry.getDefinition(g.type)!;
      expect(g.emoji).toBe(def.emoji);
      expect(g.minPlayers).toBe(def.minPlayers);
      expect(g.maxPlayers).toBe(def.maxPlayers);
      expect(g.minPlayers).toBeLessThanOrEqual(g.maxPlayers);
    }
  });

  it("usesRng はルールセットの宣言から決まり、未宣言なら乱数を使う扱い", () => {
    const find = (type: string) => gameCatalog.find((g) => g.type === type)!;
    expect(find("reversi").usesRng).toBe(false);
    expect(find("texas_holdem").usesRng).toBe(true);
    // Decathlon はメタ系（種目次第）なので宣言せず、シード入力欄を出す
    expect(find("decathlon").usesRng).toBe(true);
  });
});

describe("loadGameBoard / hasGameBoard / hasReplayBoard", () => {
  it("同じ type の盤面は 1 回だけ読み込む", async () => {
    expect(loadGameBoard("tictactoe")).toBe(loadGameBoard("tictactoe"));
    const board = await loadGameBoard("tictactoe")!;
    expect(typeof board.mount).toBe("function");
  });

  it("board 未定義のゲームは盤面なし（Raw State 表示にフォールバック）", () => {
    expect(hasGameBoard("decathlon")).toBe(false);
    expect(loadGameBoard("decathlon")).toBeNull();
    expect(hasGameBoard("unknown_game")).toBe(false);
  });

  it("replay: false のゲームはリプレイで盤面を使わない", () => {
    expect(hasGameBoard("cyber_strike")).toBe(true);
    expect(hasReplayBoard("cyber_strike")).toBe(false);
    expect(hasReplayBoard("tictactoe")).toBe(true);
  });
});
