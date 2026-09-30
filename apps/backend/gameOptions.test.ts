// apps/backend/gameOptions.test.ts
// 部屋作成時の options 検疫。エンジン予約キー・着席/点数を決めるキーを捨て、
// ゲームごとに公開しているキーだけを型と範囲を確かめて通すことを検証する。
import { describe, it, expect } from "bun:test";
import { registeredBotIdOf, sanitizeCreateOptions } from "@engine/backend/gameOptions";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { gameRegistry } from "@engine/extension-host";

describe("sanitizeCreateOptions", () => {
  it("エンジンのシード・ハッシュ設定はクライアントから受け取らないこと", () => {
    const options = sanitizeCreateOptions("reversi", {
      serverSeed: "known-seed",
      clientSeed: "my-client-seed",
      autoHash: false,
      hashInterval: 1000,
      maxHistorySize: 1,
    });
    expect(options).toEqual({ clientSeed: "my-client-seed" });

    // serverSeed を渡しても、エンジンはランダムなシードで動く（serverSeedHash が指定値のハッシュにならない）
    const def = gameRegistry.getDefinition("reversi")!;
    const a = new UniversalEngine(def.ruleset, options);
    const b = new UniversalEngine(def.ruleset, options);
    expect(a.getState().prngConfig?.clientSeed).toBe("my-client-seed");
    expect(a.getState().prngConfig?.serverSeedHash).not.toBe(
      b.getState().prngConfig?.serverSeedHash,
    );
  });

  it("着席・点数を決めるキー（playerIds / players / initialScores）を捨てること", () => {
    expect(
      sanitizeCreateOptions("mahjong_match", {
        playerIds: ["me", "me2", "me3", "me4"],
        initialScores: { me: 999999 },
        akaDora: true,
        mode: "TONPU",
      }),
    ).toEqual({ akaDora: true, mode: "TONPU" });
    expect(sanitizeCreateOptions("texas_holdem", { players: ["a", "b"] })).toEqual({});
    expect(sanitizeCreateOptions("speed", { playerIds: ["a", "b"] })).toEqual({});
  });

  it("サーバーが解釈する共通キー（playersConfig / addAi）は種別を検査して通すこと", () => {
    expect(
      sanitizeCreateOptions("reversi", { playersConfig: ["human", "minimax"], addAi: "random" }),
    ).toEqual({ playersConfig: ["human", "minimax"], addAi: "random" });
    // 未知のボット種別・型違いは捨てる
    expect(sanitizeCreateOptions("reversi", { playersConfig: ["human", "llm"] })).toEqual({});
    expect(sanitizeCreateOptions("reversi", { addAi: "evil" })).toEqual({});
    expect(sanitizeCreateOptions("reversi", { playersConfig: "human" })).toEqual({});
  });

  it("playersConfig は登録済みボット `bot:<uuid>` を書式だけ検査して通すこと", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(sanitizeCreateOptions("reversi", { playersConfig: ["human", `bot:${id}`] })).toEqual({
      playersConfig: ["human", `bot:${id}`],
    });
    expect(registeredBotIdOf(`bot:${id}`)).toBe(id);
    expect(registeredBotIdOf("bot:not-a-uuid")).toBeNull();
    expect(registeredBotIdOf("grpc_bot")).toBeNull();
    expect(
      sanitizeCreateOptions("reversi", { playersConfig: ["human", "bot:not-a-uuid"] }),
    ).toEqual({});
  });

  it("盤サイズなどの数値オプションは範囲外を捨てること（巨大な盤面でメモリを使い潰させない）", () => {
    expect(sanitizeCreateOptions("go", { size: 19, komi: 6.5 })).toEqual({ size: 19, komi: 6.5 });
    expect(sanitizeCreateOptions("go", { size: 100000 })).toEqual({});
    expect(sanitizeCreateOptions("go", { size: 9.5, komi: Infinity })).toEqual({});
    expect(sanitizeCreateOptions("reversi", { size: 8 })).toEqual({ size: 8 });
    expect(sanitizeCreateOptions("reversi", { size: 1000 })).toEqual({});
    expect(sanitizeCreateOptions("reversi_3d", { size: 1000 })).toEqual({});
    expect(sanitizeCreateOptions("tower_of_hanoi", { diskCount: 64 })).toEqual({});
  });

  it("2048 の盤面サイズは 3〜8、目標は決まった 2 のべきだけ通すこと", () => {
    expect(sanitizeCreateOptions("game_2048", { size: 5, target: 4096 })).toEqual({
      size: 5,
      target: 4096,
    });
    expect(sanitizeCreateOptions("game_2048", { size: 100, target: 3000 })).toEqual({});
  });

  it("ババ抜きの jiji は真偽値だけ通すこと", () => {
    expect(sanitizeCreateOptions("old_maid", { jiji: true })).toEqual({ jiji: true });
    expect(sanitizeCreateOptions("old_maid", { jiji: "yes" })).toEqual({});
  });

  it("Minesweeper の地雷数は盤面より少ないときだけ通すこと", () => {
    expect(sanitizeCreateOptions("minesweeper", { rows: 5, cols: 5, mineCount: 24 })).toEqual({
      rows: 5,
      cols: 5,
      mineCount: 24,
    });
    expect(sanitizeCreateOptions("minesweeper", { rows: 5, cols: 5, mineCount: 25 })).toEqual({
      rows: 5,
      cols: 5,
    });
    expect(sanitizeCreateOptions("minesweeper", { rows: 1000, cols: 1000 })).toEqual({});
  });

  it("Sudoku の initialBoard は 9×9 の 0〜9 だけ通すこと", () => {
    const board = Array.from({ length: 9 }, () => Array(9).fill(0));
    board[0][0] = 5;
    expect(sanitizeCreateOptions("sudoku", { initialBoard: board })).toEqual({
      initialBoard: board,
    });
    expect(sanitizeCreateOptions("sudoku", { initialBoard: [[1, 2, 3]] })).toEqual({});
    const bad = Array.from({ length: 9 }, () => Array(9).fill(0));
    bad[3][3] = 10;
    expect(sanitizeCreateOptions("sudoku", { initialBoard: bad })).toEqual({});
  });

  it("そのゲームで公開していないキーは、他のゲームの公開キーでも捨てること", () => {
    expect(sanitizeCreateOptions("reversi", { initialBoard: [], akaDora: true, size: 8 })).toEqual({
      size: 8,
    });
  });

  it("オブジェクト以外の options は空として扱うこと", () => {
    expect(sanitizeCreateOptions("reversi", undefined)).toEqual({});
    expect(sanitizeCreateOptions("reversi", null)).toEqual({});
    expect(sanitizeCreateOptions("reversi", "serverSeed=x")).toEqual({});
    expect(sanitizeCreateOptions("reversi", [1, 2])).toEqual({});
  });
});
