// extensions/tsume-shogi/rules/notation.test.ts
import { describe, expect, test } from "bun:test";
import {
  formatKifu,
  formatSfen,
  formatUsiMove,
  mirrorBoard,
  mirrorMove,
  parseSfen,
  parseUsiMove,
} from "@engine/ext-tsume-shogi/rules/notation";
import { KE, KI } from "@engine/ext-tsume-shogi/rules/board";

describe("SFEN と USI", () => {
  test("SFEN を読んで書き戻すと同じ。成り駒と持ち駒の数も", () => {
    const sfen = "6+Rnl/7k1/6Gp1/9/9/9/9/9/9 2GSN";
    const { board, hand } = parseSfen(sfen);
    expect(hand[KI]).toBe(2);
    expect(hand[KE]).toBe(1);
    expect(board[6]).toBe(14); // 3 一の龍
    expect(board[7]).toBe(-3); // 2 一の桂（玉方）
    expect(formatSfen(board, hand)).toBe(sfen);
  });

  test("書き方の違う SFEN は例外", () => {
    expect(() => parseSfen("9/9 -")).toThrow();
    expect(() => parseSfen("8k/9/9/9/9/9/9/9/8 -")).toThrow();
    expect(() => parseSfen("8x/9/9/9/9/9/9/9/9 -")).toThrow();
  });

  test("USI の指し手", () => {
    expect(parseUsiMove("G*5b")).toEqual({ piece: KI, to: 1 * 9 + 4 });
    expect(parseUsiMove("2c2b+")).toEqual({ from: 2 * 9 + 7, to: 1 * 9 + 7, promote: true });
    for (const m of ["G*5b", "2c2b+", "7g7f", "N*1c"])
      expect(formatUsiMove(parseUsiMove(m)!)).toBe(m);
    expect(parseUsiMove("0a1b")).toBeUndefined();
    expect(parseUsiMove("K*5e")).toBeUndefined();
  });

  test("左右の入れ替え", () => {
    const { board } = parseSfen("8k/9/8P/9/9/9/9/9/9 -");
    expect(formatSfen(mirrorBoard(board), [0, 0, 0, 0, 0, 0, 0, 0])).toBe("k8/9/P8/9/9/9/9/9/9 -");
    expect(formatUsiMove(mirrorMove(parseUsiMove("1c1b+")!))).toBe("9c9b+");
  });

  test("日本語の棋譜: 打・同・成・不成", () => {
    const { board } = parseSfen("8k/9/7N1/9/9/9/9/9/9 G");
    expect(formatKifu(board, parseUsiMove("G*1b")!, 1)).toBe("▲１二金打");
    expect(formatKifu(board, parseUsiMove("2c1a+")!, 1)).toBe("▲１一桂成");
    expect(formatKifu(board, parseUsiMove("2c3a+")!, 1, 6)).toBe("▲同桂成");
    const king = parseSfen("8k/8G/9/9/9/9/9/9/9 -").board;
    expect(formatKifu(king, parseUsiMove("1a1b")!, -1, 17)).toBe("△同玉");
    const silver = parseSfen("8k/9/9/7S1/9/9/9/9/9 -").board;
    expect(formatKifu(silver, parseUsiMove("2d2c")!, 1)).toBe("▲２三銀不成");
  });
});
